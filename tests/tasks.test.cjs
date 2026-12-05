const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const { DataDirectoryInUseError, openProduct } = require('../src/packages/core');
const { defineModel } = require('../src/packages/extension-contract');
const { createTasksModule, every } = require('../src/packages/tasks');
const { limitDatabasePages } = require('./fixtures/limited-storage.cjs');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-tasks-'));
  const directory = join(root, 'data');
  const page = join(root, 'page');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<!doctype html>');
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  return { directory, page };
}

async function read(session, module, operation, input = null) {
  const response = await session.handle(new Request('http://product/api/modules/' + module + '/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }));
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

const { createRequire } = require('node:module');
const fromNotes = createRequire(require.resolve('../src/examples/notes/package.json'));
const { OperationError } = fromNotes('@rain-noyau/extension-contract/client');
const electron = createRequire(require.resolve('../src/examples/desktop/package.json'))('electron');
const run = promisify(execFile);

async function runHostFixture(host, file, args, interrupt = false) {
  const command = [join(__dirname, 'fixtures', file), ...args];
  if (host === electron && process.platform === 'linux') command.unshift('--no-sandbox');
  let stdout;
  if (interrupt) {
    await assert.rejects(run(host, command, { timeout: 20000 }), error => {
      stdout = error.stdout;
      return !error.killed && typeof stdout === 'string' && /^{"/m.test(stdout);
    });
  } else ({ stdout } = await run(host, command, { timeout: 20000 }));
  return JSON.parse(stdout.split(/\r?\n/).find(line => line.startsWith('{"')));
}

const Memo = defineModel('memo', { text: '', trigger: '' });
const memos = { id: 'memos', models: [Memo], operations: {
  save(input, use) { use(Memo).create(input); },
  list(_, use) { return use(Memo).get({}); },
} };

test('共享产品入口只在持有目录的端就绪后调度，每次触发都有自己的任务标识', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const ready = Promise.withResolvers();
  let registrations = 0;
  const tasks = createTasksModule([{
    name: 'write-memo',
    trigger(submit) { registrations++; ready.resolve(submit); },
    async run({ id, call }) { await call('memos', 'save', { text: '任务保存', trigger: id }); },
  }]);
  const product = { page, modules: [memos, tasks] };
  assert.equal(registrations, 0);
  const session = openProduct(product, directory);
  try {
    assert.equal(registrations, 0);
    assert.throws(() => openProduct(product, directory), DataDirectoryInUseError);
    session.startBackground();
    session.startBackground();
    const submit = await ready.promise;
    const ids = [await submit(), await submit()];
    assert.notEqual(ids[0], ids[1]);
    let records;
    do {
      records = await read(session, 'tasks', 'list');
      if (records.filter(record => record.status === 'completed').length === 2) break;
      await delay(5, undefined, { signal: t.signal });
    } while (true);
    assert.deepEqual(records.map(record => record.id).sort(), ids.sort());
    assert.deepEqual((await read(session, 'memos', 'list')).map(({ text, trigger }) => [text, trigger]).sort(),
      ids.map(id => ['任务保存', id]).sort());
    assert.equal(registrations, 1);
  } finally { await session.close(); }
});

test('退出时通知在途任务并等待写入，接管端用原标识执行排队的触发', { timeout: 10000 }, async t => {
  const { directory, page } = fixture(t);
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const writing = Promise.withResolvers();
  const finishWrite = Promise.withResolvers();
  const draining = Promise.withResolvers();
  const finishTask = Promise.withResolvers();
  const registrations = [first, second];
  const product = { page, modules: [
    { ...memos, operations: { ...memos.operations, async hold(input, use) {
      memos.operations.save(input, use);
      writing.resolve();
      await finishWrite.promise;
    } } },
    createTasksModule([{
      name: 'save',
      trigger(submit) { registrations.shift().resolve(submit); },
      async run({ id, signal, call }) {
        if (id === pendingId) {
          await call('memos', 'save', { text: '接管端保存', trigger: id });
          return;
        }
        const stopped = once(signal, 'abort');
        await call('memos', 'hold', { text: '退出前保存', trigger: id });
        await stopped;
        draining.resolve();
        await finishTask.promise;
      },
    }]),
  ] };
  let pendingId;
  let session = openProduct(product, directory);
  try {
    session.startBackground();
    const submit = await first.promise;
    const runningId = await submit();
    const queued = submit();
    await writing.promise;
    const closing = session.close();
    assert.throws(() => openProduct(product, directory), DataDirectoryInUseError);
    await assert.rejects(submit(), /停止受理/);
    finishWrite.resolve();
    pendingId = await queued;
    await draining.promise;
    assert.throws(() => openProduct(product, directory), DataDirectoryInUseError);
    finishTask.resolve();
    await closing;
    session = openProduct(product, directory);
    const before = await read(session, 'tasks', 'list');
    assert.deepEqual(before.find(record => record.id === pendingId), { id: pendingId, name: 'save', status: 'pending' });
    session.startBackground();
    await second.promise;
    while (!(await read(session, 'tasks', 'list')).some(record => record.id === pendingId && record.status === 'completed')) {
      await delay(10, undefined, { signal: t.signal });
    }
    assert.deepEqual((await read(session, 'memos', 'list')).map(({ text, trigger }) => [text, trigger]).sort(),
      [['退出前保存', runningId], ['接管端保存', pendingId]].sort());
  } finally {
    finishWrite.resolve();
    finishTask.resolve();
    await session.close();
  }
});

test('两端都未运行时错过的定时触发跳过，接管后只执行新的触发', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 0 });
  const { directory, page } = fixture(t);
  const saved = Promise.withResolvers();
  const ready = [Promise.withResolvers(), Promise.withResolvers()];
  let opened = 0;
  const daily = every(86_400_000);
  const product = { page, modules: [memos, createTasksModule([{
    name: 'daily',
    trigger(submit, signal) {
      daily(submit, signal);
      ready[opened++].resolve();
    },
    async run({ call }) {
      await call('memos', 'save', { text: '今天' });
      saved.resolve();
    },
  }])] };
  let session = openProduct(product, directory);
  try {
    session.startBackground();
    await ready[0].promise;
    await session.close();
    t.mock.timers.tick(3 * 86_400_000);
    session = openProduct(product, directory);
    session.startBackground();
    await ready[1].promise;
    t.mock.timers.tick(86_400_000 - 1);
    assert.deepEqual(await read(session, 'tasks', 'list'), []);
    t.mock.timers.tick(1);
    await saved.promise;
    assert.deepEqual((await read(session, 'memos', 'list')).map(item => item.text), ['今天']);
  } finally { await session.close(); }
});

test('桌面主窗口与独立 Server 的产品入口双向交接任务标识、自定义值和完成状态', { timeout: 90000 }, async t => {
  for (const [owner, next, interrupt] of [
    [electron, process.execPath, false], [process.execPath, electron, false], [process.execPath, electron, true],
  ]) {
    const { directory, page } = fixture(t);
    function open(host, phase, forceExit = false) {
      const args = forceExit ? ['--interrupt', directory, page, phase] : [directory, page, phase];
      return runHostFixture(host, 'task-handoff.cjs', args, forceExit);
    }
    const before = await open(owner, '持有端', interrupt);
    const pending = before.tasks.find(record => record.status === 'pending');
    assert.ok(pending);
    assert.deepEqual(before.memos.map(item => item.text), ['持有端']);
    const after = await open(next, '接管端');
    assert.deepEqual(after.tasks.find(record => record.id === pending.id), { ...pending, status: 'completed' });
    assert.deepEqual(after.memos.filter(item => item.text === '持有端'), before.memos);
    assert.deepEqual(after.memos.filter(item => item.text === '接管端').map(item => item.trigger), [pending.id]);
  }
});

test('一个触发条件订阅失败后，其余任务仍能受理触发并保存资料', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const ready = Promise.withResolvers();
  const saved = Promise.withResolvers();
  const errors = t.mock.method(console, 'error', () => {});
  const session = openProduct({ page, modules: [memos, createTasksModule([{
    name: 'available',
    trigger(submit) { ready.resolve(submit); },
    async run({ id, call }) {
      await call('memos', 'save', { text: '正常执行', trigger: id });
      saved.resolve();
    },
  }, {
    name: 'unavailable',
    trigger() { throw new Error('订阅源离线'); },
    run() {},
  }])] }, directory);
  try {
    session.startBackground();
    const submit = await ready.promise;
    const id = await submit();
    await saved.promise;
    assert.deepEqual((await read(session, 'memos', 'list')).map(record => record.trigger), [id]);
    assert.ok(errors.mock.calls.some(({ arguments: args }) => args.includes('unavailable')));
  } finally { await session.close(); }
});

test('库存加 10 后强退，接管端按安全重试声明处理原标识，完成后强退也只加一次', { timeout: 120000 }, async t => {
  for (const [owner, next] of [[process.execPath, electron], [electron, process.execPath]]) {
    for (const retry of ['safe', 'manual']) {
      const { directory, page } = fixture(t);
      function open(host, phase) {
        return runHostFixture(host, 'task-recovery.cjs', [directory, page, retry, phase], phase !== 'inspect');
      }
      const first = await open(owner, 'start');
      const [id] = first.calls;
      assert.deepEqual(first.records, [{ id, name: 'add-stock', status: 'running' }]);
      const recovered = await open(next, 'recover');
      const status = retry === 'safe' ? 'completed' : 'unconfirmed';
      assert.deepEqual(recovered.records, [{ id, name: 'add-stock', status }]);
      assert.deepEqual(recovered.calls, retry === 'safe' ? [id] : []);
      const inspected = await open(owner, 'inspect');
      assert.deepEqual(inspected.records, recovered.records);
      assert.deepEqual(inspected.calls, []);
      assert.deepEqual(inspected.stock.map(({ count, applied }) => ({ count, applied })), [{ count: 10, applied: [id] }]);
    }
  }
});

test('长任务在第 60 项退出，另一端用原标识从第 61 项继续', { timeout: 90000 }, async t => {
  for (const [owner, next] of [[process.execPath, electron], [electron, process.execPath]]) {
    const { directory, page } = fixture(t);
    const open = (host, phase) => runHostFixture(host, 'task-progress.cjs', [directory, page, phase]);
    const before = await open(owner, 'start');
    const [id] = before.calls;
    assert.deepEqual(before.items, Array.from({ length: 60 }, (_, i) => i + 1));
    const after = await open(next, 'recover');
    assert.deepEqual(after.records, [{ id, name: 'process-items', status: 'completed' }]);
    assert.deepEqual(after.calls, [id]);
    assert.deepEqual(after.items, Array.from({ length: 40 }, (_, i) => i + 61));
  }
});

for (const outcome of ['成功', '磁盘写满', '回执丢失']) {
  test(`页面提交甲后任务提交乙，任务保存${outcome}时重读并单独核对任务状态`, { timeout: 10000 }, async t => {
    const { directory, page } = fixture(t);
    const Note = defineModel('note', { title: '', body: '' });
    let saves = 0;
    const notes = { id: 'notes', models: [Note], operations: {
      save({ title, body }, use) {
        saves++;
        const rows = use(Note);
        if (!rows.update({}, { title })) rows.create({ title });
        rows.update({}, { body });
      },
      list(_, use) { return use(Note).get({}).map(({ title, body }) => ({ title, body })); },
    } };
    const ready = Promise.withResolvers();
    const startSave = Promise.withResolvers();
    const observed = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const first = { title: '甲', body: '甲的正文' };
    const second = { title: '乙', body: '乙的正文' };
    const tasks = createTasksModule([{
      name: 'edit-note',
      trigger(submit) { ready.resolve(submit); },
      async run({ call }) {
        await startSave.promise;
        let failure;
        try {
          await call('notes', 'save', outcome === '磁盘写满' ? { ...second, body: '乙'.repeat(256 * 1024) } : second);
        } catch (error) { failure = error; }
        observed.resolve({ failure, notes: await call('notes', 'list') });
        await finish.promise;
        if (failure?.rejected) throw failure;
      },
    }]);
    const product = { page, modules: [notes, { ...tasks, background(runtime) {
      return tasks.background({ ...runtime, async call(module, operation, input) {
        const result = await runtime.call(module, operation, input);
        if (operation === 'save' && outcome === '回执丢失') throw new Error('保存回执丢失');
        return result;
      } });
    } }] };
    const limit = limitDatabasePages(t, 32);
    let session = openProduct(product, directory);
    limit.restore();
    try {
      session.startBackground();
      const submit = await ready.promise;
      const id = await submit();
      const pageSave = read(session, 'notes', 'save', first);
      startSave.resolve();
      await pageSave;
      const { failure, notes: reread } = await observed.promise;
      const expected = [outcome === '磁盘写满' ? first : second];
      assert.deepEqual(reread, expected);
      if (outcome === '磁盘写满') {
        assert.ok(failure instanceof OperationError && failure.rejected);
        assert.equal(failure.status, 507);
      } else if (outcome === '回执丢失') assert.match(failure.message, /回执丢失/);
      else assert.equal(failure, undefined);
      assert.deepEqual(await read(session, 'tasks', 'list'), [{ id, name: 'edit-note', status: 'running' }]);
      finish.resolve();
      const status = outcome === '磁盘写满' ? 'unconfirmed' : 'completed';
      while ((await read(session, 'tasks', 'list'))[0].status === 'running') await delay(5, undefined, { signal: t.signal });
      await session.close();
      session = openProduct(product, directory);
      assert.deepEqual(await read(session, 'tasks', 'list'), [{ id, name: 'edit-note', status }]);
      assert.deepEqual(await read(session, 'notes', 'list'), expected);
      assert.equal(saves, 2);
    } finally {
      startSave.resolve();
      finish.resolve();
      await session.close();
    }
  });
}
