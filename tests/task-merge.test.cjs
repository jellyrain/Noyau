const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { openProduct } = require('../src/packages/core');
const { defineModel } = require('../src/packages/extension-contract');
const { createTasksModule } = require('../src/packages/tasks');
const { planClock } = require('./fixtures/plan-clock.cjs');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { waitForSettledTasks } = require('./fixtures/task-host.cjs');

function directoryFor(t) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-task-merge-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const page = join(root, 'page');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<!doctype html>');
  return { page, directory: join(root, 'data') };
}

const name = '检查更新';
const Check = defineModel('check', { run: '', scope: '', position: 0 });
const checks = { id: 'checks', models: [Check], operations: {
  save({ id, scope }, use) {
    use(Check).create({ run: id, scope, position: use(Check).count({}) });
  },
  list(_, use) {
    return use(Check).get({}, { orderBy: { position: 'asc' } }).map(row => [row.run, row.scope]);
  },
} };

function open(t, tasks) {
  let session;
  t.after(() => session?.close());
  const { directory, page } = directoryFor(t);
  const clock = planClock('2026-06-01T00:00Z');
  session = openProduct({
    page, modules: [checks, createTasksModule(tasks, { clock })],
    managementAccess: { tasks: { run: 'local', createPlan: 'local', updatePlan: 'local', listPlans: 'local',
      pausePlan: 'local', deletePlan: 'local', planHistory: 'local', sourcePlans: 'local' } },
  }, directory);
  async function call(module, operation = 'list', input = null, expected = 200) {
    const response = await session.handle(new Request('http://product/api/modules/' + module + '/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), 'local');
    assert.equal(response.status, expected, operation);
    if (expected === 200) return (await response.json()).data;
  }
  return { start: session.startBackground, clock, call, run: input => call('tasks', 'run', { name, input }) };
}

test('同组请求可以独立排队，全量检查并入最早受理的等待任务', { timeout: 5000 }, async t => {
  const { call, run, start } = open(t, [{
    name, group: '更新',
    merge(waiting, incoming) { if (incoming === '全量') return incoming; },
    async run({ id, input, call }) { await call('checks', 'save', { id, scope: input }); },
  }]);
  const ids = [];
  for (const scope of ['甲', '乙', '丙', '丁', '戊']) ids.push(await run(scope));
  assert.equal(new Set(ids).size, 5);
  assert.equal(await run('全量'), ids[0]);
  start();
  await waitForSettledTasks(call, t.signal);
  assert.deepEqual(await call('checks'), [[ids[0], '全量'], [ids[1], '乙'], [ids[2], '丙'], [ids[3], '丁'], [ids[4], '戊']]);
});

async function until(t, read, ready) {
  for (let i = 0; i < 200; i++) {
    const rows = await read();
    if (ready(rows)) return rows;
    await delay(10, undefined, { signal: t.signal });
  }
  assert.fail('未等到预期结果：' + JSON.stringify(await read()));
}

test('同组串行且运行中的任务不再合并，其他组可独立完成', { timeout: 5000 }, async t => {
  const hold = Promise.withResolvers();
  const { call, run, start } = open(t, [{
    name, group: input => input.channel,
    merge(left, right) { return { channel: left.channel, scope: left.scope + right.scope }; },
    async run({ id, input, call }) {
      await call('checks', 'save', { id, scope: input.scope });
      if (input.scope === '日常') await hold.promise;
    },
  }, {
    name: '同步', group: '甲',
    async run({ id, call }) { await call('checks', 'save', { id, scope: '同步' }); },
  }]);
  start();
  try {
    const first = await run({ channel: '甲', scope: '日常' });
    await until(t, () => call('checks'), rows => rows.length);
    const later = await run({ channel: '甲', scope: '作品' });
    assert.notEqual(later, first);
    const sync = await call('tasks', 'run', { name: '同步' });
    assert.equal(await run({ channel: '甲', scope: '与分集' }), later);
    const other = await run({ channel: '乙', scope: '全量' });
    const records = await until(t, () => call('tasks'), rows => rows.some(r => r.id === other && r.status === 'completed'));
    assert.deepEqual(records.filter(r => r.status === 'pending').map(r => r.id).sort(), [later, sync].sort());
    assert.deepEqual(await call('checks'), [[first, '日常'], [other, '全量']]);
    hold.resolve();
    await waitForSettledTasks(call, t.signal);
    assert.deepEqual(await call('checks'), [[first, '日常'], [other, '全量'], [later, '作品与分集'], [sync, '同步']]);
  } finally { hold.resolve(); }
});

test('就绪时两条到期计划并入已有手动检查，共用最早的任务标识且合并内容生效', { timeout: 5000 }, async t => {
  const { call, run, start, clock } = open(t, [{
    name, group: '更新',
    merge(waiting, incoming) { return [...waiting, ...incoming]; },
    async run({ id, input, call }) { await call('checks', 'save', { id, scope: input.sort().join('、') }); },
  }]);
  const schedule = { kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' };
  const first = await call('tasks', 'createPlan', { name, ...schedule, input: ['甲'] });
  const second = await call('tasks', 'createPlan', { name, ...schedule, input: ['乙'] });
  await call('tasks', 'updatePlan', { id: first.id, ...schedule });
  await call('tasks', 'updatePlan', { id: second.id, ...schedule, input: ['丙'] });
  const id = await run(['丁']);
  clock.set('2026-06-01T01:00Z');
  start();
  const plans = await until(t, () => call('tasks', 'listPlans'), rows => rows.every(row => row.lastRunId));
  assert.deepEqual(plans.map(row => row.lastRunId), [id, id]);
  assert.deepEqual(plans.map(row => row.input).sort(), [['丙'], ['甲']]);
  assert.deepEqual(plans.map(row => row.nextAt), Array(2).fill(Date.parse('2026-06-02T01:00Z')));
  assert.deepEqual(await waitForSettledTasks(call, t.signal), [{ name, id, status: 'completed' }]);
  assert.deepEqual(await call('checks'), [[id, '丁、丙、甲']]);
  for (const plan of [first, second]) {
    await call('tasks', 'deletePlan', { id: plan.id });
    const history = await call('tasks', 'planHistory', { id: plan.id, at: plan.nextAt });
    assert.equal(history.runId, id);
    assert.equal(history.plan.id, plan.id);
  }
  assert.deepEqual(new Set(await call('tasks', 'sourcePlans', { id })), new Set([
    { id: first.id, at: first.nextAt }, { id: second.id, at: second.nextAt },
  ]));
  assert.deepEqual(await call('tasks'), [{ name, id, status: 'completed' }]);
});

test('等待和执行期间分别强退再换端，安全重试沿用原内容，新触发只并入等待任务', { timeout: 150000 }, async t => {
  for (const [owner, next, retry] of [[process.execPath, electron, 'safe'], [electron, process.execPath, 'manual']]) {
    const { directory, page } = directoryFor(t);
    const open = (host, phase) => runHostFixture(host, 'task-merge.cjs', [directory, page, retry, phase], phase !== 'recover');
    const waiting = await open(owner, 'waiting');
    const { id } = waiting;
    assert.deepEqual(waiting.records.filter(r => r.name === name), [{ id, name, status: 'pending' }]);
    assert.deepEqual(waiting.plans.map(plan => plan.lastRunId), retry === 'safe' ? [id, id] : [id]);
    const running = await open(next, 'running');
    assert.deepEqual(running.plans, waiting.plans);
    const later = running.id;
    assert.notEqual(id, later);
    assert.deepEqual(new Set(running.records.filter(r => r.name === name)), new Set([
      { id, name, status: 'running' }, { id: later, name, status: 'pending' },
    ]));
    const after = await open(owner, 'recover');
    assert.deepEqual(new Set(after.records.filter(r => r.name === name)), new Set([
      { id, name, status: retry === 'safe' ? 'completed' : 'unconfirmed' },
      { id: later, name, status: 'completed' },
    ]));
    if (retry === 'safe') {
      assert.deepEqual(after.plans.map(plan => plan.lastRunId), [later, later]);
      assert.deepEqual(new Set(after.checks), new Set([[id, ['A', 'B', 'C']], [later, ['A', 'B', 'D']]]));
    } else {
      assert.deepEqual(after.plans, waiting.plans);
      assert.deepEqual(after.checks, [[later, ['D']]]);
    }
    t.diagnostic('换端接管 ' + JSON.stringify({ retry, id, later, after }));
  }
});

test('计划或手动请求的分组无效时不受理，合并不能把已受理的任务移到别组', async t => {
  const { call, run } = open(t, [{
    name, group: input => input?.channel,
    merge() { return { channel: '乙' }; },
    run() {},
  }]);
  await call('tasks', 'createPlan', { name, kind: 'daily', time: '09:00', timeZone: 'UTC' }, 400);
  assert.deepEqual(await call('tasks', 'listPlans'), []);
  await call('tasks', 'run', { name, input: { channel: 42 } }, 400);
  const id = await run({ channel: '甲' });
  await call('tasks', 'run', { name, input: { channel: '甲' } }, 400);
  assert.deepEqual(await call('tasks'), [{ id, name, status: 'pending' }]);
});

test('计划保留 JSON 输入，省略时沿用原值，显式传 null 时清空', async t => {
  const { call } = open(t, [{ name, run() {} }]);
  const schedule = { kind: 'daily', time: '09:00', timeZone: 'UTC' };
  const plan = await call('tasks', 'createPlan', { name, ...schedule, input: { all: false, works: [0, null] } });
  assert.deepEqual(plan.input, { all: false, works: [0, null] });
  const edit = { id: plan.id, ...schedule };
  await call('tasks', 'updatePlan', { ...edit, input: false });
  assert.equal((await call('tasks', 'updatePlan', edit)).input, false);
  await call('tasks', 'updatePlan', { ...edit, input: null });
  assert.equal('input' in (await call('tasks', 'listPlans'))[0], false);
});
