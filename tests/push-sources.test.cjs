const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { openProduct } = require('../src/packages/core');
const { createPushModule, pushHistoryFields } = require('../src/packages/push');
const { createTasksModule, taskHistoryFields } = require('../src/packages/tasks');
const { createTransferModule } = require('../src/packages/transfer');
const { updates, reminder } = require('./fixtures/reliable-push-save.cjs');
const { waitForSettledTasks } = require('./fixtures/task-host.cjs');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-push-sources-'));
  const page = join(root, 'page');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<!doctype html>');
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  return { directory: join(root, 'data'), page };
}

function fixture(t, backup = false) {
  let session;
  t.after(() => session?.close());
  const { directory, page } = workspace(t);
  const name = '检查更新';
  const tasks = createTasksModule([{
    name,
    async run({ input, call }) { await call('updates', Array.isArray(input) ? 'saveSteps' : 'save', input); },
  }]);
  const actions = {
    async saveSteps(steps, { transaction }) {
      for (const step of steps) await transaction(use => updates.operations.save(step, use));
    },
  };
  const push = createPushModule([{
    id: 'inbox',
    availability() { return { available: true }; },
    send() { return { status: 'accepted', receipt: '42' }; },
  }], { reliable: true });
  const transfer = backup && createTransferModule({
    product: 'updates', file: join(directory, '..', 'history.jsonl'), defaultTags: ['历史'],
    fields: { ...taskHistoryFields(['历史']), ...pushHistoryFields(['历史']) },
  });
  session = openProduct({
    page, modules: [{ ...updates, actions }, tasks, push, ...transfer ? [transfer] : []],
    managementAccess: {
      tasks: { run: 'local', sourcePlans: 'local' },
      push: { messagesForTask: 'local', sourceTask: 'local', clearHistory: 'local' },
      ...transfer && { transfer: { import: 'local' } },
    },
  }, directory);
  session.startBackground();
  async function call(id, operation = 'list', input = null, entry = 'local', status = 200) {
    const response = await session.handle(new Request('http://product/api/modules/' + id + '/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), entry);
    assert.equal(response.status, status, id + '/' + operation);
    if (status === 200) return (await response.json()).data;
  }
  async function run(input) {
    const id = await call('tasks', 'run', { name, input });
    await waitForSettledTasks(call, t.signal);
    return id;
  }
  return { call, run, session };
}

test('按任务标识查到本次业务保存登记的所有消息编号，列表保持原状', { timeout: 5000 }, async t => {
  const { call, run } = fixture(t);
  const runId = await run({ episode: 6, reminders: [reminder, { ...reminder, target: '编辑组' }] });
  const records = await call('push');
  assert.equal(records.length, 2);
  assert.ok(records.every(record => !('runId' in record)));
  assert.deepEqual((await call('push', 'messagesForTask', { runId })).sort(), records.map(row => row.id).sort());
});

test('可靠推送只关联首次登记任务，重复登记不补写或覆盖来源', { timeout: 5000 }, async t => {
  const { call, run } = fixture(t);
  const draft = { episode: 6, reminders: [reminder] };
  const first = await run(draft);
  const [message] = await call('push');
  const other = { ...reminder, target: '编辑组', runId: first };
  const [external] = await call('updates', 'save', { ...draft, reminders: [other] });
  const second = await run({ ...draft, reminders: [reminder, other] });
  assert.notEqual(first, second);
  assert.equal(await call('push', 'sourceTask', { id: message.id }), first);
  assert.equal(await call('push', 'sourceTask', { id: external.id }), null);
  assert.deepEqual(await call('push', 'messagesForTask', { runId: first }), [message.id]);
  assert.deepEqual(await call('push', 'messagesForTask', { runId: second }), []);
});

test('任务分步保存时取消后一笔，只保留前一笔已保存的进度、消息和关联', { timeout: 5000 }, async t => {
  const { call, run } = fixture(t);
  const runId = await run([
    { episode: 6, reminders: [reminder] },
    { episode: 7, reminders: [{ ...reminder, target: '编辑组' }], fail: true },
  ]);
  assert.equal((await call('tasks'))[0].status, 'unconfirmed');
  assert.deepEqual(await call('updates', 'read'), { progress: [6], events: ['第6集'] });
  const messages = await call('push');
  assert.deepEqual(messages.map(row => row.target), ['值班组']);
  assert.deepEqual(await call('push', 'messagesForTask', { runId }), [messages[0].id]);
  assert.equal(await call('push', 'sourceTask', { id: messages[0].id }), runId);
});

test('清理推送历史后不再查到关联，重复登记也不重新显示', { timeout: 5000 }, async t => {
  const { call, run } = fixture(t);
  const draft = { episode: 6, reminders: [reminder] };
  const runId = await run(draft);
  const [id] = await call('push', 'messagesForTask', { runId });
  while ((await call('push'))[0].result.status !== 'accepted') await delay(5, undefined, { signal: t.signal });
  assert.equal(await call('push', 'clearHistory'), 1);
  await run(draft);
  assert.deepEqual(await call('push', 'messagesForTask', { runId }), []);
  await call('push', 'sourceTask', { id }, 'local', 400);
});

test('备份恢复后可反查首次登记任务，无可靠来源的历史保持未知', { timeout: 5000 }, async t => {
  const { call, run } = fixture(t, true);
  const draft = { episode: 6, reminders: [reminder] };
  const [external] = await call('updates', 'save', draft);
  const runId = await run({ ...draft, reminders: [reminder, { ...reminder, target: '编辑组' }] });
  const [id] = await call('push', 'messagesForTask', { runId });
  await call('transfer', 'export');
  await call('transfer', 'import', { replace: true });
  assert.equal(await call('push', 'sourceTask', { id }), runId);
  assert.equal(await call('push', 'sourceTask', { id: external.id }), null);
  assert.deepEqual(await call('push', 'messagesForTask', { runId }), [id]);
});

test('授权的客户端只读到关联标识，访客列表权限不能反查任务或推送详情', { timeout: 5000 }, async t => {
  const { listTaskPushIds, getPushSourceTask } = await import('../src/packages/push/dist/client.mjs');
  const { call, run, session } = fixture(t);
  const runId = await run({ episode: 6, reminders: [reminder] });
  const [record] = await call('push', 'list', null, 'guest');
  const { id } = record;
  const [task] = await call('tasks', 'list', null, 'guest');
  assert.equal(task.id, runId);
  for (const [module, operation, input] of [
    ['tasks', 'sourcePlans', { id: runId }], ['push', 'messagesForTask', { runId }], ['push', 'sourceTask', { id }],
  ]) await call(module, operation, input, 'guest', 403);
  t.mock.method(globalThis, 'fetch', (url, init) => session.handle(new Request(new URL(url, 'http://product'), init), 'local'));
  assert.deepEqual(await listTaskPushIds({ runId }), [id]);
  assert.equal(await getPushSourceTask({ id }), runId);
  assert.deepEqual(await call('tasks', 'sourcePlans', { id: runId }), []);
  await call('tasks', 'detail', { id: runId }, 'local', 403);
  await call('tasks', 'planHistory', { id: runId, at: Date.now() }, 'local', 403);
  await call('push', 'detail', { id }, 'local', 403);
});

test('默认仅后台可查关联，普通模块不能指定来源任务', { timeout: 5000 }, async t => {
  const { directory, page } = workspace(t);
  const checked = Promise.withResolvers();
  const tasks = createTasksModule([{
    name: '检查更新',
    trigger(submit) { void submit(); },
    async run({ id, call }) {
      const [message] = await call('updates', 'save', { episode: 6, reminders: [reminder] });
      const source = await call('push', 'sourceTask', { id: message.id });
      const messages = await call('push', 'messagesForTask', { runId: id });
      const plans = await call('tasks', 'sourcePlans', { id });
      checked.resolve({ id, message, source, messages, plans });
    },
  }]);
  const external = Promise.withResolvers();
  const outside = {
    id: 'outside', operations: {},
    async background({ call }) {
      const { id } = await checked.promise;
      const [other] = await call('updates', 'save', { episode: 7, reminders: [{ ...reminder, target: '编辑组' }] }, id);
      external.resolve(await call('push', 'sourceTask', { id: other.id }));
    },
  };
  const push = createPushModule([{
    id: 'inbox', availability: () => ({ available: true }), send: () => ({ status: 'accepted', receipt: '42' }),
  }], { reliable: true });
  const session = openProduct({ page, modules: [updates, tasks, push, outside] }, directory);
  try {
    session.startBackground();
    const { id, message, source, messages, plans } = await checked.promise;
    assert.equal(source, id);
    assert.deepEqual(messages, [message.id]);
    assert.deepEqual(plans, []);
    assert.equal(await external.promise, null);
    for (const [path, input] of [
      ['push/messagesForTask', { runId: id }], ['push/sourceTask', { id: message.id }], ['tasks/sourcePlans', { id }],
    ]) {
      const response = await session.handle(new Request('http://product/api/modules/' + path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
      }), 'local');
      assert.equal(response.status, 403);
    }
  } finally { await session.close(); }
});

for (const [from, to, label] of [
  [electron, process.execPath, '桌面 App 交给独立 Server'],
  [process.execPath, electron, '独立 Server 交给桌面 App'],
]) {
  test(label + '，本机日志轮转后按计划和消息双向核对合并任务的进度、重试和回执', { timeout: 60000 }, async t => {
    const { directory, page } = workspace(t);
    const first = await runHostFixture(from, 'push-sources.cjs', [directory, page, 'write']);
    assert.deepEqual(first.before.map(row => row.message), ['已保存检查结果']);
    assert.deepEqual(first.after, []);
    assert.deepEqual(first.logs.map(row => row.message), ['下一次记录']);
    const next = await runHostFixture(to, 'push-sources.cjs', [directory, page, 'read']);
    assert.deepEqual(next.logs, []);
    assert.deepEqual(next.received, []);
    assert.deepEqual(next.history, first.history);
    assert.deepEqual(next.tasks, first.tasks);
    assert.deepEqual(next.saved, { progress: [6], events: ['第6集', '第6集'] });
    assert.equal(next.tasks.length, 2);
    assert.equal(next.history.length, 2);
    const [a, b] = next.history;
    const runId = a.task.id;
    assert.notEqual(first.duplicate, runId);
    assert.equal(a.trigger.runId, runId);
    assert.equal(b.trigger.runId, runId);
    assert.notEqual(a.trigger.plan.id, b.trigger.plan.id);
    assert.deepEqual(a.task.attempts[0].progress, { stage: '已检查', completed: 3 });
    assert.equal(a.task.status, 'completed');
    assert.deepEqual(a.messages, b.messages);
    assert.equal(a.messages.length, 3);
    const results = {
      开发组: [{ status: 'failed', reason: '渠道繁忙', retryable: true }, { status: 'accepted', receipt: '开发组 已收' }],
      测试组: [{ status: 'accepted', receipt: '测试组 已收' }],
      产品组: [{ status: 'failed', reason: '目标不存在' }],
    };
    const at = Date.parse('2026-06-01T01:00Z');
    assert.equal(first.received.length, 4);
    assert.equal(next.reports.length, 2);
    for (const { file } of next.reports) {
      const content = readFileSync(join(directory, '..', 'reports', file), 'utf8');
      assert.doesNotMatch(content, /开发组|测试组|产品组|目标不存在|已收|第6集|渠道繁忙|已检查|下一次记录/);
      assert.ok(!content.includes(first.duplicate));
      const report = JSON.parse(content);
      assert.equal(report.environment.host, to === electron ? 'desktop' : 'server');
      assert.equal(report.task.id, runId);
      assert.equal(report.task.status, 'completed');
      assert.deepEqual(new Set(report.plans), new Set([a, b].map(({ trigger }) => ({
        id: trigger.plan.id, at, runId, status: 'onTime', reason: 'onTime', due: true, acceptedAt: at,
      }))));
      assert.equal(report.messages.length, 3);
      for (const { detail: { record, attempts } } of a.messages) {
        const message = report.messages.find(item => item.id === record.id);
        assert.equal(message.channel, 1);
        assert.equal(message.status, record.result.status);
        assert.deepEqual(message.attempts, attempts.map(({ attempt, startedAt, endedAt, result }) => ({
          attempt, startedAt, endedAt, status: result.status, error: result.status === 'failed' ? 'deliveryFailed' : null,
        })));
      }
    }
    for (const { source, origins, detail: { record, attempts } } of a.messages) {
      assert.equal(source, runId);
      assert.deepEqual(new Set(origins), new Set([{ id: a.trigger.plan.id, at }, { id: b.trigger.plan.id, at }]));
      const { id, target } = record;
      assert.deepEqual(attempts.map(item => item.result), results[target]);
      assert.deepEqual(first.received.filter(item => item.id === id),
        results[target].map(() => ({ id, target, message: reminder.message })));
    }
    t.diagnostic(JSON.stringify({ runId, received: first.received, progress: a.task.attempts[0].progress, results }));
  });
}
