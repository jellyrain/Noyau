const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { openProduct } = require('../src/packages/core');
const fromHost = createRequire(require.resolve('../src/packages/server/package.json'));
const { createDiagnosticsModule } = fromHost('@rain-noyau/core/diagnostics');
const { createLogsModule } = fromHost('@rain-noyau/core/logs');
const { createPushModule, pushHistoryFields } = require('../src/packages/push');
const { createTasksModule, taskHistoryFields } = require('../src/packages/tasks');
const { waitForSettledTasks } = require('./fixtures/task-host.cjs');
const { planClock } = require('./fixtures/plan-clock.cjs');
const { updates, reminder } = require('./fixtures/reliable-push-save.cjs');

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-diagnostics-'));
  const page = join(root, 'page');
  const directory = join(root, 'data');
  const output = join(root, 'reports');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<!doctype html>');
  let session;
  t.after(async () => {
    await session?.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function open(modules, managementAccess) {
    session = openProduct({ page, modules, managementAccess }, directory, { host: 'desktop' });
    session.startBackground();
    return session;
  }
  async function call(id, operation = 'list', input = null, entry = 'local', expected = 200) {
    const response = await session.handle(new Request('http://product/api/modules/' + id + '/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), entry);
    if (response.status !== expected) assert.fail(id + '/' + operation + ' ' + response.status + ' ' + await response.text());
    if (expected === 200) return (await response.json()).data;
  }
  return { open, call, page, directory, output };
}

test('按任务标识导出本次执行的已知时间、状态和导出环境，排除名称、输入和进度原文', { timeout: 5000 }, async t => {
  const { open, call, output } = workspace(t);
  const name = '私有任务名';
  const clock = planClock('2026-06-01T01:00Z');
  const tasks = createTasksModule([{
    name,
    async run({ input, report }) {
      await report({ stage: '私有阶段', value: input });
      clock.set('2026-06-01T01:02Z');
    },
  }], { clock });
  const session = open([tasks, createDiagnosticsModule({ directory: output })], {
    tasks: { run: 'local' }, diagnostics: { export: 'local' },
  });
  const startedAt = clock.now();
  const runId = await call('tasks', 'run', { name, input: '私有输入' });
  await waitForSettledTasks(call, t.signal);
  assert.equal((await call('tasks', 'list', null, 'guest'))[0].id, runId);
  await call('diagnostics', 'export', { runId }, 'guest', 403);
  await call('tasks', 'detail', { id: runId }, 'local', 403);
  const { file } = await call('diagnostics', 'export', { runId });
  assert.match(file, /^diagnostics-[0-9a-f-]+\.json$/);
  assert.equal((await session.handle(new Request('http://product/' + file), 'guest')).status, 404);
  const content = readFileSync(join(output, file), 'utf8');
  assert.doesNotMatch(content, /私有|noyau-diagnostics-/);
  const report = JSON.parse(content);
  assert.equal(report.environment.host, 'desktop');
  assert.equal(report.environment.version, require('../src/packages/core/package.json').version);
  assert.ok(Number.isSafeInteger(report.exportedAt));
  assert.deepEqual(report.task, {
    id: runId, status: 'completed',
    attempts: [{ attempt: 1, startedAt, endedAt: clock.now(), status: 'completed', error: null }],
  });
});

test('按一次计划导出跳过的原因，缺少历史时保持未知，不把未受理的工作写成已执行', { timeout: 5000 }, async t => {
  const { open, call, output } = workspace(t);
  const clock = planClock('2026-06-01T00:00Z');
  const name = '检查更新';
  const tasks = createTasksModule([{ name, run() {} }], { clock });
  open([tasks, createDiagnosticsModule({ directory: output })], {
    tasks: { createPlan: 'local' }, diagnostics: { export: 'local' },
  });
  const { id } = await call('tasks', 'createPlan', {
    name, kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai', enabled: false,
  });
  clock.set('2026-06-01T01:00Z');
  for (const [at, status, reason, due] of [
    [clock.now(), 'skipped', 'paused', false],
    [Date.parse('2026-05-31T01:00Z'), 'unknown', 'noHistory', null],
  ]) {
    const { file } = await call('diagnostics', 'export', { planId: id, at });
    const report = JSON.parse(readFileSync(join(output, file), 'utf8'));
    assert.deepEqual(report.plans, [{ id, at, status, reason, due, acceptedAt: null, runId: null }]);
    assert.equal(report.task, null);
  }
  assert.deepEqual(await call('tasks'), []);
});

test('异常、渠道回执和本机日志回显敏感值时，诊断包只保留错误类别与已知结果', { timeout: 5000 }, async t => {
  const { open, call, output } = workspace(t);
  const message = 'episode-title-2xb';
  const channel = 'private-channel-5tw';
  const business = 'subscription-6zq';
  const credential = 'bot-credential-74c';
  const target = 'receiver-98k';
  const echo = [message, business, credential, target].join('/');
  const reminders = ['ok', 'refused', 'lost'].map(key => ({
    channel, target: { group: target, key }, message, dedupKey: 'private-key-' + key,
  }));
  const received = [];
  const push = createPushModule([{
    id: channel, availability: () => ({ available: true }),
    send(input, signal, id) {
      received.push({ input, id });
      if (input.target.key === 'ok') return { status: 'accepted', receipt: echo };
      if (input.target.key === 'refused') return { status: 'failed', reason: echo };
      throw new Error(echo);
    },
  }], { reliable: true });
  const tasks = createTasksModule([{
    name: echo,
    async run({ input, call, report }) {
      await report({ stage: message, input });
      await call('updates', 'save', { episode: 6, reminders });
      await call('logs', 'write', { level: 'error', module: channel, message: 'private-debug ' + echo });
      throw new Error(echo);
    },
  }]);
  const logs = createLogsModule({ directory: join(output, '..', 'logs') });
  open([tasks, push, updates, logs, createDiagnosticsModule({ directory: output })], {
    tasks: { run: 'local', detail: 'local' }, logs: { list: 'local' }, diagnostics: { export: 'local' },
  });
  const runId = await call('tasks', 'run', { name: echo, input: business });
  await waitForSettledTasks(call, t.signal);
  assert.equal((await call('tasks', 'detail', { id: runId })).attempts[0].error, echo);
  assert.equal((await call('logs'))[0].message, 'private-debug ' + echo);
  let records;
  do {
    await delay(5, undefined, { signal: t.signal });
    records = await call('push');
  } while (records.length !== 3 || !records.every(({ result }) => (result.reason ?? result.receipt) === echo));
  const { file } = await call('diagnostics', 'export', { runId });
  assert.deepEqual(readdirSync(output), [file]);
  const content = readFileSync(join(output, file), 'utf8');
  for (const value of [message, channel, business, credential, target, 'private-key-', 'private-debug']) {
    assert.equal(content.includes(value), false, value);
  }
  const report = JSON.parse(content);
  assert.equal(report.task.status, 'unconfirmed');
  assert.equal(report.task.attempts[0].error, 'taskException');
  assert.equal(report.messages.length, 3);
  const outcomes = {
    ok: ['accepted', null], refused: ['failed', 'deliveryFailed'], lost: ['unconfirmed', 'receiptUnknown'],
  };
  assert.equal(received.length, 3);
  for (const { id, input } of received) {
    const row = report.messages.find(item => item.id === id);
    assert.equal(input.message, message);
    assert.equal(input.target.group, target);
    assert.deepEqual([row.status, row.attempts[0].error], outcomes[input.target.key]);
  }
  assert.deepEqual(await call('push'), records);
  assert.deepEqual(await call('updates', 'read'), { progress: [6], events: ['第6集'] });
});

test('恢复只保留累计次数和明确失败的推送历史，诊断包保留序号和状态，未知时间留空', { timeout: 5000 }, async t => {
  const { createTransferModule } = require('../src/packages/transfer');
  const { open, call, output } = workspace(t);
  const tasks = createTasksModule([{
    name: '检查', run: ({ call }) => call('updates', 'save', { episode: 6, reminders: [reminder] }),
  }]);
  const push = createPushModule([{
    id: reminder.channel, availability: () => ({ available: true }),
    send: () => ({ status: 'failed', reason: '旧拒收原因' }),
  }], { reliable: true });
  const tags = ['历史'];
  const fields = { ...taskHistoryFields(tags), ...pushHistoryFields(tags) };
  delete fields['push:attempt'];
  const transfer = createTransferModule({ product: 'checks', file: join(output, '..', 'backup'), defaultTags: tags, fields });
  open([tasks, push, updates, transfer, createDiagnosticsModule({ directory: output })], {
    tasks: { run: 'local' }, transfer: { import: 'local' }, diagnostics: { export: 'local' },
  });
  const runId = await call('tasks', 'run', { name: '检查' });
  await waitForSettledTasks(call, t.signal);
  while ((await call('push'))[0]?.result.status !== 'failed') await delay(5, undefined, { signal: t.signal });
  await call('transfer', 'export');
  await call('transfer', 'import', { replace: true });
  const { file } = await call('diagnostics', 'export', { runId });
  const content = readFileSync(join(output, file), 'utf8');
  assert.doesNotMatch(content, /旧拒收原因/);
  assert.deepEqual(JSON.parse(content).messages[0].attempts, [
    { attempt: 1, startedAt: null, endedAt: null, status: 'failed', error: 'deliveryFailed' },
  ]);
});

test('后台默认可导出超时后实际完成的任务，能查看详情的页面仍不能导出', { timeout: 5000 }, async t => {
  const { open, call, output } = workspace(t);
  const startedAt = Date.parse('2026-06-01T01:00Z');
  const clock = planClock('2026-06-01T01:00Z');
  const result = Promise.withResolvers();
  const tasks = createTasksModule([{
    name: '检查更新', timeoutMs: 1000,
    trigger(submit) { void submit(); },
    async run({ signal }) {
      const timedOut = new Promise(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      clock.set('2026-06-01T01:00:01Z');
      await timedOut;
      clock.set('2026-06-01T01:01Z');
    },
  }], { clock });
  const background = {
    id: 'audit', operations: {},
    async background({ call }) {
      for (;;) {
        const [task] = await call('tasks', 'list');
        if (task?.status === 'completed') {
          result.resolve(await call('diagnostics', 'export', { runId: task.id }));
          return;
        }
        await delay(5, undefined, { signal: t.signal });
      }
    },
  };
  const session = open([tasks, createDiagnosticsModule({ directory: output }), background], {
    tasks: { detail: 'guest' },
  });
  const { file } = await result.promise;
  const { task, messages } = JSON.parse(readFileSync(join(output, file), 'utf8'));
  const id = task.id;
  assert.equal((await call('tasks', 'detail', { id }, 'guest')).status, 'completed');
  for (const entry of ['local', 'guest']) await call('diagnostics', 'export', { runId: id }, entry, 403);
  const { callOperation } = await import('../src/packages/extension-contract/dist/client.mjs');
  t.mock.method(globalThis, 'fetch', (url, init) => session.handle(new Request(new URL(url, 'http://product'), init), 'local'));
  await assert.rejects(callOperation('diagnostics', 'export', { runId: id }), { status: 403 });
  assert.deepEqual(readdirSync(output), [file]);
  assert.equal(messages, null);
  assert.deepEqual(task.attempts, [{
    attempt: 1, startedAt, endedAt: clock.now(), status: 'completed', error: null,
    timedOutAt: startedAt + 1000, stopRequest: { reason: 'timeout', requestedAt: startedAt + 1000 },
  }]);
});

test('诊断包拒绝写入资料或公开页面目录，文件系统报错也不向调用者显示本机路径', { timeout: 5000 }, async t => {
  const { open, call, page, directory, output } = workspace(t);
  const tasks = createTasksModule([{ name: '检查更新', run() {} }]);
  const grants = { tasks: { run: 'local' }, diagnostics: { export: 'guest' } };
  const localFile = join(output, '..', 'private-file');
  writeFileSync(localFile, '请保留');
  let runId;
  for (const path of [directory, page, localFile, output]) {
    const session = open([tasks, createDiagnosticsModule({ directory: path })], grants);
    runId ??= await call('tasks', 'run', { name: '检查更新' });
    await waitForSettledTasks(call, t.signal);
    if (path !== output) {
      const response = await session.handle(new Request('http://product/api/modules/diagnostics/export', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runId }),
      }), 'guest');
      assert.equal(response.status, 400);
      assert.doesNotMatch(await response.text(), /private-file|noyau-diagnostics-/);
    } else {
      for (const input of [
        { planId: 'private-value', at: 1 }, { planId: runId, at: 1 }, { runId, file: localFile }, { runId, at: 1 },
      ]) await call('diagnostics', 'export', input, 'guest', 400);
      const { file } = await call('diagnostics', 'export', { runId }, 'guest');
      assert.deepEqual(readdirSync(output), [file]);
    }
    await session.close();
  }
  assert.equal(readFileSync(localFile, 'utf8'), '请保留');
  assert.deepEqual(readdirSync(page), ['index.html']);
});
