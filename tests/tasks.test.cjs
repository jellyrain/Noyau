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

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-tasks-'));
  const directory = join(root, 'data');
  const page = join(root, 'page');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<!doctype html>');
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  return { directory, page };
}

async function read(session, module, operation) {
  const response = await session.handle(new Request('http://product/api/modules/' + module + '/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null',
  }));
  assert.equal(response.status, 200);
  return (await response.json()).data;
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
  const electron = require('node:module').createRequire(require.resolve('../src/examples/desktop/package.json'))('electron');
  const run = promisify(execFile);
  for (const [owner, next, interrupt] of [
    [electron, process.execPath, false], [process.execPath, electron, false], [process.execPath, electron, true],
  ]) {
    const { directory, page } = fixture(t);
    async function open(host, phase, forceExit = false) {
      const args = [join(__dirname, 'fixtures/task-handoff.cjs'), directory, page, phase];
      if (forceExit) args.splice(1, 0, '--interrupt');
      if (host === electron && process.platform === 'linux') args.unshift('--no-sandbox');
      let stdout;
      if (forceExit) {
        await assert.rejects(run(host, args, { timeout: 20000 }), error => {
          stdout = error.stdout;
          return !error.killed && typeof stdout === 'string' && stdout.includes('{"tasks":');
        });
      } else ({ stdout } = await run(host, args, { timeout: 20000 }));
      return JSON.parse(stdout.split(/\r?\n/).find(line => line.startsWith('{"tasks":')));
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
