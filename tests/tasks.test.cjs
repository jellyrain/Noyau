const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const { DataDirectoryInUseError, openProduct } = require('../src/packages/core');
const { defineModel } = require('../src/packages/extension-contract');
const { createTasksModule, every, taskHistoryFields } = require('../src/packages/tasks');
const { createPushModule, registerPush } = require('../src/packages/push');
const { updates, reminder } = require('./fixtures/reliable-push-save.cjs');
const { createTransferModule } = require('../src/packages/transfer');
const { limitDatabasePages } = require('./fixtures/limited-storage.cjs');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { check } = require('./fixtures/acceptance.cjs');
const { planClock } = require('./fixtures/plan-clock.cjs');
const { waitForSettledTasks } = require('./fixtures/task-host.cjs');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-tasks-'));
  const directory = join(root, 'data');
  const page = join(root, 'page');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<!doctype html>');
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  return { directory, page };
}

function post(session, module, operation, input, entry) {
  return session.handle(new Request('http://product/api/modules/' + module + '/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }), entry);
}

async function read(session, module, operation, input = null, entry) {
  const response = await post(session, module, operation, input, entry);
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

const { createRequire } = require('node:module');
const fromNotes = createRequire(require.resolve('../src/examples/notes/package.json'));
const { OperationError } = fromNotes('@rain-noyau/extension-contract/client');

const Memo = defineModel('memo', { text: '', trigger: '' });
const memos = { id: 'memos', models: [Memo], operations: {
  save(input, use) { use(Memo).create(input); },
  list(_, use) { return use(Memo).get({}); },
} };

test('按任务标识查询每次执行的起止时间，列表权限不包含详情', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const clock = planClock('2026-06-01T09:00:00Z');
  const startedAt = clock.now();
  const name = '检查更新';
  const tasks = createTasksModule([{
    name,
    run() { clock.set('2026-06-01T09:00:07Z'); },
  }], { clock });
  const session = openProduct({ page, modules: [tasks], managementAccess: { tasks: { run: 'local', detail: 'local' } } }, directory);
  try {
    const id = await read(session, 'tasks', 'run', { name }, 'local');
    const detail = () => read(session, 'tasks', 'detail', { id }, 'local');
    assert.deepEqual(await detail(), { id, name, status: 'pending', attempts: [] });
    session.startBackground();
    const summary = { id, name, status: 'completed' };
    assert.deepEqual(await waitForSettledTasks(module => read(session, module, 'list'), t.signal), [summary]);
    assert.equal((await post(session, 'tasks', 'detail', { id }, 'guest')).status, 403);
    assert.equal((await post(session, 'tasks', 'detail', { id: 'tasks:run/missing' }, 'local')).status, 400);
    assert.deepEqual(await detail(), { ...summary, attempts: [{
      attempt: 1, startedAt, endedAt: startedAt + 7000, durationMs: 7000, status: 'completed', progress: null, error: null,
    }] });
  } finally { await session.close(); }
});

test('任务超时时间须为正整数毫秒数', () => {
  for (const timeoutMs of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1000', null]) {
    assert.throws(() => createTasksModule([{ name: '检查', timeoutMs, run() {} }]), /超时/);
  }
});

test('同步任务阻塞计时器，按原时限记录超时和完成，不补写停止请求', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const startedAt = Date.parse('2026-06-01T09:00:00Z');
  let now = startedAt;
  const clock = { now: () => now, schedule: () => () => {} };
  const name = '同步检查';
  let notified = false;
  function product(timeoutMs) {
    const tasks = createTasksModule([{
      name, timeoutMs,
      run({ signal }) {
        signal.addEventListener('abort', () => { notified = true; });
        now += 5000;
      },
    }], { clock });
    return { page, modules: [tasks], managementAccess: { tasks: { run: 'local', detail: 'local' } } };
  }
  const session = openProduct(product(3000), directory);
  let id;
  try {
    session.startBackground();
    id = await read(session, 'tasks', 'run', { name }, 'local');
    await waitForSettledTasks(module => read(session, module, 'list'), t.signal);
    assert.equal(notified, false);
  } finally { await session.close(); }
  const next = openProduct(product(6000), directory);
  try {
    const { status, attempts } = await read(next, 'tasks', 'detail', { id }, 'local');
    assert.equal(status, 'completed');
    assert.equal(attempts[0].timedOutAt, startedAt + 3000);
    assert.equal(attempts[0].durationMs, 5000);
    assert.equal(attempts[0].stopRequest, undefined);
  } finally { await next.close(); }
});

for (const reason of ['cancel', 'timeout']) {
  const action = reason === 'cancel' ? '取消后任务实际停止' : '超时后任务迟到完成';
  test(`等待${action}才运行同组下一项，已保存的进度和待发消息仍有效`, { timeout: 5000 }, async t => {
    const { directory, page } = fixture(t);
    const clock = planClock('2026-06-01T09:00:00Z');
    const saved = Promise.withResolvers();
    const notified = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const available = Promise.withResolvers();
    const received = [];
    const push = createPushModule([{
      id: 'inbox',
      availability: () => available.promise,
      send(message) { received.push(message); return { status: 'accepted', receipt: '42' }; },
    }], { reliable: true });
    const starts = [];
    const tasks = createTasksModule([{
      name: '检查', timeoutMs: 3000,
      async run({ id, call, signal, report }) {
        starts.push(id);
        const [message] = await call('updates', 'save', { episode: 6, reminders: [reminder] });
        await report({ stage: '已保存', completed: 6 });
        signal.addEventListener('abort', () => notified.resolve(), { once: true });
        saved.resolve({ message, signal });
        await finish.promise;
        if (reason === 'cancel') signal.throwIfAborted();
      },
    }, { name: '同步', run({ id }) { starts.push(id); } }], { clock });
    const session = openProduct({
      page, modules: [tasks, updates, push],
      managementAccess: { tasks: { run: 'local', detail: 'guest', cancel: 'local' } },
    }, directory);
    try {
      session.startBackground();
      const id = await read(session, 'tasks', 'run', { name: '检查' }, 'local');
      const { message, signal } = await saved.promise;
      const detail = () => read(session, 'tasks', 'detail', { id }, 'guest');
      assert.equal((await post(session, 'tasks', 'cancel', { id }, 'guest')).status, 403);
      assert.equal((await detail()).attempts[0].stopRequest, undefined);
      clock.set('2026-06-01T09:00:02Z');
      assert.equal(signal.aborted, false);
      if (reason === 'cancel') assert.equal(await read(session, 'tasks', 'cancel', { id }, 'local'), true);
      else clock.set('2026-06-01T09:00:03Z');
      const stopRequest = { reason, requestedAt: clock.now() };
      assert.deepEqual((await detail()).attempts[0].stopRequest, stopRequest);
      await notified.promise;
      clock.set('2026-06-01T09:00:04Z');
      assert.equal(await read(session, 'tasks', 'cancel', { id }, 'local'), false);
      const next = await read(session, 'tasks', 'run', { name: '同步' }, 'local');
      const running = await detail();
      assert.equal(running.status, 'running');
      assert.equal(running.attempts[0].endedAt, null);
      assert.deepEqual(running.attempts[0].stopRequest, stopRequest);
      assert.deepEqual(starts, [id]);
      assert.equal((await read(session, 'tasks', 'detail', { id: next }, 'guest')).status, 'pending');
      assert.deepEqual(await read(session, 'push', 'list'), [message]);
      clock.set('2026-06-01T09:00:05Z');
      finish.resolve();
      await waitForSettledTasks(module => read(session, module, 'list'), t.signal);
      assert.deepEqual(starts, [id, next]);
      const following = await read(session, 'tasks', 'detail', { id: next }, 'guest');
      assert.equal(following.attempts[0].startedAt, clock.now());
      const ended = await detail();
      const status = reason === 'cancel' ? 'stopped' : 'completed';
      assert.equal(ended.status, status);
      assert.deepEqual(ended.attempts, [{
        attempt: 1, startedAt: clock.now() - 5000, endedAt: clock.now(), durationMs: 5000, status,
        progress: { stage: '已保存', completed: 6 }, error: null, stopRequest, timedOutAt: clock.now() - 2000,
      }]);
      assert.deepEqual(await read(session, 'updates', 'read'), { progress: [6], events: ['第6集'] });
      available.resolve({ available: true });
      while ((await read(session, 'push', 'list'))[0].result.status !== 'accepted') {
        await delay(5, undefined, { signal: t.signal });
      }
      assert.deepEqual(received, [{ target: reminder.target, message: reminder.message }]);
      t.diagnostic(JSON.stringify({ ended, received }));
    } finally {
      finish.resolve();
      available.resolve({ available: true });
      await session.close();
    }
  });
}

test('单独授权取消可中止支持信号的等待，其他异常仍供核对', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const started = [Promise.withResolvers(), Promise.withResolvers()];
  const tasks = createTasksModule([{
    name: '等待',
    async run({ input, signal }) {
      started[input].resolve();
      try {
        await delay(60_000, undefined, { signal });
      } finally {
        if (input === 1) throw new Error('释放资源失败');
      }
    },
  }]);
  const session = openProduct({
    page, modules: [tasks], managementAccess: { tasks: { run: 'local', cancel: 'guest', detail: 'local' } },
  }, directory);
  try {
    assert.equal((await post(session, 'tasks', 'cancel', null)).status, 400);
    assert.equal((await post(session, 'tasks', 'cancel', { id: 'tasks:run/missing' })).status, 400);
    const first = await read(session, 'tasks', 'run', { name: '等待', input: 0 }, 'local');
    const second = await read(session, 'tasks', 'run', { name: '等待', input: 1 }, 'local');
    assert.equal(await read(session, 'tasks', 'cancel', { id: first }), false);
    session.startBackground();
    for (const [index, id] of [first, second].entries()) {
      await started[index].promise;
      assert.equal((await post(session, 'tasks', 'detail', { id })).status, 403);
      assert.equal(await read(session, 'tasks', 'cancel', { id }), true);
    }
    await waitForSettledTasks(module => read(session, module, 'list'), t.signal);
    const stopped = await read(session, 'tasks', 'detail', { id: first }, 'local');
    assert.equal(stopped.status, 'stopped');
    assert.equal(stopped.attempts[0].error, null);
    const failed = await read(session, 'tasks', 'detail', { id: second }, 'local');
    assert.equal(failed.status, 'unconfirmed');
    assert.equal(failed.attempts[0].error, '释放资源失败');
    assert.equal(failed.attempts[0].stopRequest.reason, 'cancel');
    assert.equal(await read(session, 'tasks', 'cancel', { id: second }), false);
  } finally { await session.close(); }
});

test('不同组任务同时等待时，各自的耗时从开始执行算起', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const clock = planClock('2026-06-01T09:00:00Z');
  const tasks = createTasksModule([
    { name: '同步', group: '甲', run() { clock.set('2026-06-01T09:00:05Z'); } },
    { name: '检查', group: '乙', run() { clock.set('2026-06-01T09:00:06Z'); } },
  ], { clock });
  const session = openProduct({ page, modules: [tasks], managementAccess: { tasks: { run: 'local', detail: 'local' } } }, directory);
  try {
    await read(session, 'tasks', 'run', { name: '同步' }, 'local');
    const id = await read(session, 'tasks', 'run', { name: '检查' }, 'local');
    session.startBackground();
    await waitForSettledTasks(module => read(session, module, 'list'), t.signal);
    const { attempts } = await read(session, 'tasks', 'detail', { id }, 'local');
    assert.equal(attempts[0].durationMs, 1000);
  } finally { await session.close(); }
});

test('报告以调用时的进度为准，无效或迟到的报告不能改写最后进度', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const name = '检查更新';
  let lateReport;
  const tasks = createTasksModule([{
    name,
    async run({ report }) {
      lateReport = report;
      const progress = { stage: '检查', counts: { completed: 30 } };
      const saving = report(progress);
      progress.counts.completed = 45;
      await saving;
      await assert.rejects(report({ stage: '  ' }), /阶段/);
      await assert.rejects(report({ stage: '检查', completed: NaN }), /JSON/);
    },
  }]);
  const session = openProduct({ page, modules: [tasks], managementAccess: { tasks: { run: 'local', detail: 'local' } } }, directory);
  try {
    session.startBackground();
    const id = await read(session, 'tasks', 'run', { name }, 'local');
    const records = await waitForSettledTasks(module => read(session, module, 'list'), t.signal);
    assert.deepEqual(records, [{ name, id, status: 'completed' }]);
    await assert.rejects(lateReport({ stage: '迟到' }), /结束/);
    const { attempts } = await read(session, 'tasks', 'detail', { id }, 'local');
    assert.deepEqual(attempts[0].progress, { stage: '检查', counts: { completed: 30 } });
  } finally { await session.close(); }
});

test('业务保存后任务抛错，重开仍能核对已保存的内容、最后进度和异常', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const clock = planClock('2026-06-01T09:00:00Z');
  const startedAt = clock.now();
  const name = '检查更新';
  let running;
  const tasks = createTasksModule([{
    name,
    async run({ id, call, report }) {
      await report({ stage: '检查', completed: 0 });
      await call('memos', 'save', { text: '没有新集', trigger: id });
      await report({ stage: '已保存', completed: 30 });
      running = await call('tasks', 'detail', { id });
      clock.set('2026-06-01T09:00:02Z');
      throw new Error('读取下一页超时');
    },
  }], { clock });
  const product = { page, modules: [memos, tasks], managementAccess: { tasks: { run: 'local' } } };
  let session = openProduct(product, directory);
  try {
    session.startBackground();
    const id = await read(session, 'tasks', 'run', { name }, 'local');
    const records = await waitForSettledTasks(module => read(session, module, 'list'), t.signal);
    assert.deepEqual(records, [{ name, id, status: 'unconfirmed' }]);
    const progress = { stage: '已保存', completed: 30 };
    assert.deepEqual(running, { name, id, status: 'running', attempts: [{
      attempt: 1, status: 'running', startedAt, endedAt: null, durationMs: null, progress, error: null,
    }] });
    assert.equal((await post(session, 'tasks', 'detail', { id }, 'local')).status, 403);
    await session.close();
    session = openProduct({ ...product, managementAccess: { tasks: { detail: 'local' } } }, directory);
    const detail = await read(session, 'tasks', 'detail', { id }, 'local');
    assert.deepEqual(detail, { name, id, status: 'unconfirmed', attempts: [{
      attempt: 1, status: 'unconfirmed', startedAt, endedAt: startedAt + 2000, durationMs: 2000, progress, error: '读取下一页超时',
    }] });
    assert.deepEqual((await read(session, 'memos', 'list')).map(({ text, trigger }) => [text, trigger]), [['没有新集', id]]);
    t.diagnostic(JSON.stringify(detail));
  } finally { await session.close(); }
});

test('核对任务后单独授权重试，沿用原任务标识和开始时的合并内容', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const name = '检查更新';
  const started = [];
  const tasks = createTasksModule([{
    name, safeToRetry: true,
    merge: (left, right) => [...left, ...right],
    async run({ id, input, report }) {
      started.push({ id, input });
      await report({ stage: '检查', completed: started.length });
      if (started.length === 1) throw new Error('服务暂时不可用');
    },
  }]);
  const session = openProduct({
    page, modules: [tasks],
    managementAccess: { tasks: { run: 'guest', detail: 'guest', retry: 'local' } },
  }, directory);
  try {
    const id = await read(session, 'tasks', 'run', { name, input: ['甲'] });
    assert.equal(await read(session, 'tasks', 'run', { name, input: ['乙'] }), id);
    session.startBackground();
    const settled = () => waitForSettledTasks(module => read(session, module, 'list'), t.signal);
    assert.deepEqual(await settled(), [{ id, name, status: 'unconfirmed' }]);
    const detail = () => read(session, 'tasks', 'detail', { id });
    const [first] = (await detail()).attempts;
    assert.equal(first.error, '服务暂时不可用');
    const request = { id, attempt: first.attempt };
    assert.equal((await post(session, 'tasks', 'retry', request, 'guest')).status, 403);
    for (const invalid of [null, { id }, { id, attempt: 0 }, { ...request, input: ['丙'] }]) {
      assert.equal((await post(session, 'tasks', 'retry', invalid, 'local')).status, 400);
    }
    assert.deepEqual(started, [{ id, input: ['甲', '乙'] }]);
    assert.equal(await read(session, 'tasks', 'retry', request, 'local'), true);
    assert.deepEqual(await settled(), [{ id, name, status: 'completed' }]);
    assert.deepEqual(started, [{ id, input: ['甲', '乙'] }, { id, input: ['甲', '乙'] }]);
    const { attempts } = await detail();
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts[0], first);
    assert.deepEqual(attempts[1].progress, { stage: '检查', completed: 2 });
    assert.equal(attempts[1].status, 'completed');
  } finally { await session.close(); }
});

test('业务保存后异常，重开核对并重试原任务只计入一次奖励、发送一次提醒', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const Award = defineModel('award', { task: '', points: 0 }, { unique: [['task']] });
  const awards = { id: 'awards', models: [Award], operations: {
    grant(task, use) {
      use(Award).insertIgnore(['task'], { task, points: 10 });
      return registerPush(use, { channel: 'inbox', target: '甲', message: '获得 10 积分', dedupKey: task });
    },
    list(_, use) { return use(Award).get({}).map(({ task, points }) => ({ task, points })); },
  } };
  const received = [];
  const push = createPushModule([{
    id: 'inbox',
    availability() { return { available: true }; },
    send(message) { received.push(message); return { status: 'accepted', receipt: '42' }; },
  }], { reliable: true });
  const name = '发放奖励';
  const tasks = createTasksModule([{
    name, safeToRetry: true,
    async run({ id, call, report }) {
      const message = await call('awards', 'grant', id);
      await report({ stage: '已保存', message: message.id });
      if (message.result.status === 'pending') throw new Error('保存后意外中断');
    },
  }]);
  const product = { page, modules: [awards, tasks, push] };
  const access = { run: 'local', detail: 'local' };
  let session = openProduct({ ...product, managementAccess: { tasks: access } }, directory);
  const settled = () => waitForSettledTasks(module => read(session, module, 'list'), t.signal);
  try {
    session.startBackground();
    const id = await read(session, 'tasks', 'run', { name }, 'local');
    assert.deepEqual(await settled(), [{ id, name, status: 'unconfirmed' }]);
    const request = { id, attempt: 1 };
    assert.equal((await post(session, 'tasks', 'retry', request, 'local')).status, 403);
    while ((await read(session, 'push', 'list'))[0].result.status !== 'accepted') {
      await delay(5, undefined, { signal: t.signal });
    }
    const [message] = await read(session, 'push', 'list');
    await session.close();
    session = openProduct({ ...product, managementAccess: { tasks: { ...access, retry: 'local' } } }, directory);
    session.startBackground();
    const before = await read(session, 'awards', 'list');
    assert.deepEqual(before, [{ task: id, points: 10 }]);
    assert.equal(await read(session, 'tasks', 'retry', request, 'local'), true);
    assert.deepEqual(await settled(), [{ id, name, status: 'completed' }]);
    const { attempts } = await read(session, 'tasks', 'detail', { id }, 'local');
    assert.deepEqual(attempts.map(item => item.progress.message), [message.id, message.id]);
    assert.deepEqual(await read(session, 'awards', 'list'), before);
    assert.deepEqual(await read(session, 'push', 'list'), [message]);
    assert.deepEqual(received, [{ target: '甲', message: '获得 10 积分' }]);
    t.diagnostic(JSON.stringify({ before, attempts, message, received }));
  } finally { await session.close(); }
});

test('重复重试已停止的任务只受理一次，迟到请求不能触发下一次重试', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const name = '同步';
  const started = [];
  const second = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const tasks = createTasksModule([{
    name, safeToRetry: true,
    async run({ id, signal, call }) {
      started.push(id);
      if (started.length === 2) {
        second.resolve();
        await finish.promise;
      }
      if (started.length <= 2) {
        await call('tasks', 'cancel', { id });
        signal.throwIfAborted();
      }
    },
  }]);
  const session = openProduct({
    page, modules: [tasks], managementAccess: { tasks: { run: 'local', retry: 'guest', detail: 'local' } },
  }, directory);
  try {
    const id = await read(session, 'tasks', 'run', { name }, 'local');
    const retry = attempt => read(session, 'tasks', 'retry', { id, attempt }, 'guest');
    const settled = () => waitForSettledTasks(module => read(session, module, 'list'), t.signal);
    assert.equal(await retry(1), false);
    session.startBackground();
    assert.deepEqual(await settled(), [{ id, name, status: 'stopped' }]);
    assert.deepEqual((await Promise.all([retry(1), retry(1)])).sort(), [false, true]);
    await second.promise;
    assert.equal(await retry(2), false);
    finish.resolve();
    assert.deepEqual(await settled(), [{ id, name, status: 'stopped' }]);
    assert.equal(await retry(1), false);
    assert.equal(await retry(2), true);
    assert.deepEqual(await settled(), [{ id, name, status: 'completed' }]);
    assert.equal(await retry(3), false);
    assert.deepEqual(started, [id, id, id]);
    const { attempts } = await read(session, 'tasks', 'detail', { id }, 'local');
    assert.deepEqual(attempts.map(a => [a.attempt, a.status, a.stopRequest?.reason]), [
      [1, 'stopped', 'cancel'], [2, 'stopped', 'cancel'], [3, 'completed', undefined],
    ]);
  } finally { finish.resolve(); await session.close(); }
});

test('重试还在排队时换端，新端未声明可安全重试则保留任务结果待确认', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const name = '检查';
  const started = [];
  const task = {
    name, run({ id }) {
      started.push(id);
      throw new Error('服务离线');
    },
  };
  function open(definition) {
    return openProduct({
      page, modules: [createTasksModule([definition])],
      managementAccess: { tasks: { run: 'local', detail: 'local', retry: 'local' } },
    }, directory);
  }
  const safe = { ...task, safeToRetry: true };
  let session = open(safe);
  const settled = () => waitForSettledTasks(module => read(session, module, 'list'), t.signal);
  try {
    const id = await read(session, 'tasks', 'run', { name }, 'local');
    session.startBackground();
    await settled();
    const original = await read(session, 'tasks', 'detail', { id }, 'local');
    assert.equal(original.status, 'unconfirmed');
    await session.close();
    session = open(safe);
    assert.equal(await read(session, 'tasks', 'retry', { id, attempt: 1 }, 'local'), true);
    assert.deepEqual(await read(session, 'tasks', 'list'), [{ id, name, status: 'pending' }]);
    await session.close();
    session = open(task);
    session.startBackground();
    await settled();
    assert.deepEqual(started, [id]);
    assert.deepEqual(await read(session, 'tasks', 'detail', { id }, 'local'), original);
    assert.equal(await read(session, 'tasks', 'retry', { id, attempt: 1 }, 'local'), false);
  } finally { await session.close(); }
});

test('恢复执行中的历史只保留已知进度，缺少执行经过时不推测时间和原因', { timeout: 5000 }, async t => {
  const { directory, page } = fixture(t);
  const clock = planClock('2026-06-01T09:00:00Z');
  const ready = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const name = '检查更新';
  const tasks = createTasksModule([{
    name, safeToRetry: true,
    async run({ id, call, report }) {
      await report({ stage: '检查', completed: 30 });
      await call('tasks', 'cancel', { id });
      ready.resolve();
      await finish.promise;
    },
  }], { clock });
  const tags = ['任务列表', '完整历史'];
  const transfer = createTransferModule({
    product: 'tasks', file: directory + '.jsonl',
    fields: { ...taskHistoryFields(['完整历史']), 'tasks:run': { name: tags, status: tags } },
  });
  const product = { page, modules: [tasks, transfer], managementAccess: { tasks: { run: 'local', detail: 'local', retry: 'local' } } };
  const source = openProduct(product, directory);
  try {
    source.startBackground();
    const id = await read(source, 'tasks', 'run', { name }, 'local');
    await ready.promise;
    assert.equal((await post(source, 'tasks', 'cancel', { id }, 'local')).status, 403);
    for (const tag of tags) {
      await read(source, 'transfer', 'export', { tags: [tag] });
      const target = openProduct(product, directory + tag);
      try {
        await read(target, 'transfer', 'import');
        assert.equal(await read(target, 'tasks', 'retry', { id, attempt: 1 }, 'local'), false);
        assert.deepEqual(await read(target, 'tasks', 'detail', { id }, 'local'), {
          id, name, status: 'unconfirmed',
          attempts: tag === '任务列表' ? [] : [{
            attempt: 1, status: 'unconfirmed', startedAt: clock.now(), endedAt: null, durationMs: null, error: null,
            progress: { stage: '检查', completed: 30 },
            stopRequest: { reason: 'cancel', requestedAt: clock.now() },
          }],
        });
      } finally { await target.close(); }
    }
  } finally {
    finish.resolve();
    await source.close();
  }
});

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
      assert.equal(recovered.retried, false);
      const status = retry === 'safe' ? 'completed' : 'unconfirmed';
      const inspected = await open(owner, 'inspect');
      const [interrupted] = first.detail.attempts;
      assert.deepEqual(interrupted, {
        attempt: 1, startedAt: interrupted.startedAt, endedAt: null, durationMs: null,
        status: 'running', error: null, progress: { stage: '已保存库存' },
      });
      assert.ok(Number.isFinite(interrupted.startedAt));
      assert.deepEqual(recovered.detail.attempts[0], { ...interrupted, status: 'unconfirmed' });
      assert.equal(recovered.detail.attempts.length, retry === 'safe' ? 2 : 1);
      if (retry === 'safe') {
        const second = recovered.detail.attempts[1];
        assert.equal(second.attempt, 2);
        assert.equal(second.status, 'completed');
        assert.deepEqual(second.progress, { stage: '已核对库存' });
        assert.ok(Number.isFinite(second.endedAt));
      }
      assert.deepEqual(inspected.detail, recovered.detail);
      t.diagnostic(JSON.stringify(recovered.detail));
      const host = owner === electron ? 'desktop' : 'server';
      const records = [{ id, name: 'add-stock', status }];
      check(t, `task/${host}/${retry}`, {
        recovered: { records, calls: retry === 'safe' ? [id] : [] },
        reopened: { records, calls: [] }, stock: [{ count: 10, applied: [id] }],
      }, {
        recovered: { records: recovered.records, calls: recovered.calls },
        reopened: { records: inspected.records, calls: inspected.calls },
        stock: inspected.stock.map(({ count, applied }) => ({ count, applied })),
      });
    }
  }
});

test('停止请求已保存时强退，另一端接管后不自动重跑，仍按原消息编号发送', { timeout: 120000 }, async t => {
  for (const [owner, next, reason] of [[electron, process.execPath, 'cancel'], [process.execPath, electron, 'timeout']]) {
    for (const retry of ['safe', 'manual']) {
      const { directory, page } = fixture(t);
      const before = await runHostFixture(owner, 'task-stop.cjs', [directory, page, reason, retry], true);
      const [id] = before.started;
      const [attempt] = before.detail.attempts;
      assert.equal(before.detail.status, 'running');
      assert.deepEqual(attempt.stopRequest, {
        reason, requestedAt: Date.parse(reason === 'cancel' ? '2026-06-01T09:00:00Z' : '2026-06-01T09:00:03Z'),
      });
      assert.equal(before.message.result.status, 'pending');
      assert.deepEqual(before.received, []);
      const after = await runHostFixture(next, 'task-stop.cjs', [directory, page, 'recover', retry]);
      assert.deepEqual(after.started, []);
      assert.deepEqual(after.detail, {
        id, name: '检查', status: 'unconfirmed', attempts: [{
          ...attempt, status: 'unconfirmed', endedAt: null, durationMs: null, error: null,
          progress: { stage: '已保存', completed: 6 },
        }],
      });
      assert.deepEqual(after.business, { progress: [6], events: ['第6集'] });
      assert.deepEqual(after.message, { ...before.message, attempts: 1, result: { status: 'accepted', receipt: '42' } });
      assert.deepEqual(after.received, [{ target: reminder.target, message: reminder.message }]);
      t.diagnostic(JSON.stringify({ retry, ...after }));
    }
  }
});

test('第 60 项保存并请求停止后强退，另一端核对后手动重试从第 61 项继续', { timeout: 90000 }, async t => {
  for (const [owner, next] of [[process.execPath, electron], [electron, process.execPath]]) {
    const { directory, page } = fixture(t);
    const before = await runHostFixture(owner, 'task-progress.cjs', [directory, page, 'interrupt'], true);
    const [id] = before.calls;
    const [attempt] = before.detail.attempts;
    assert.deepEqual(before.items, Array.from({ length: 60 }, (_, i) => i + 1));
    assert.equal(attempt.stopRequest.reason, 'cancel');
    assert.deepEqual(attempt.progress, { stage: '处理', completed: 60, total: 80 });
    const after = await runHostFixture(next, 'task-progress.cjs', [directory, page, 'retry']);
    assert.deepEqual(after.beforeRetry, {
      id, name: 'process-items', status: 'unconfirmed', attempts: [{ ...attempt, status: 'unconfirmed' }],
    });
    assert.deepEqual(after.records, [{ id, name: 'process-items', status: 'completed' }]);
    assert.deepEqual(after.calls, [id]);
    assert.deepEqual(after.inputs, [{ total: 80 }]);
    assert.deepEqual(after.items, Array.from({ length: 20 }, (_, i) => i + 61));
    const [first, second] = after.detail.attempts;
    assert.deepEqual(first, after.beforeRetry.attempts[0]);
    assert.equal(second.attempt, 2);
    assert.equal(second.status, 'completed');
    assert.deepEqual(second.progress, { stage: '处理', completed: 80, total: 80 });
    t.diagnostic(JSON.stringify({ resumed: after.items, detail: after.detail }));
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
    const [first, second] = after.detail.attempts;
    assert.equal(first.startedAt, before.detail.attempts[0].startedAt);
    assert.ok(Number.isFinite(first.endedAt));
    assert.ok(first.error);
    assert.equal(first.status, 'unconfirmed');
    assert.deepEqual(first.progress, { stage: '处理', completed: 60, total: 100 });
    assert.equal(second.status, 'completed');
    assert.deepEqual(second.progress, { stage: '处理', completed: 100, total: 100 });
    t.diagnostic(JSON.stringify(after.detail));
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
    const limit = limitDatabasePages(t, 96);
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
