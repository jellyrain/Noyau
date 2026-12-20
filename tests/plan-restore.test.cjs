const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { openProduct } = require('../src/packages/core');
const { createTasksModule, taskHistoryFields } = require('../src/packages/tasks');
const { createTransferModule } = require('../src/packages/transfer');
const { createPlansProduct } = require('../src/examples/plans/product.cjs');
const { planClock } = require('./fixtures/plan-clock.cjs');
const { request, waitForSettledTasks } = require('./fixtures/task-host.cjs');
const { serve } = require('../src/packages/server');

test('只恢复计划时对过去显示无法判断，从恢复起记录暂停的安排', async t => {
  const { openTaskHost } = require('./fixtures/task-host.cjs');
  const root = mkdtempSync(join(tmpdir(), 'noyau-plan-only-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const clock = planClock('2026-06-01T00:30Z');
  const tags = ['计划'];
  const product = createPlansProduct(clock);
  product.modules.push(createTransferModule({
    product: 'plans', file: join(root, 'plans.jsonl'), defaultTags: tags,
    fields: { 'tasks:plan': taskHistoryFields(tags)['tasks:plan'] },
  }));
  const source = await openTaskHost(product, join(root, 'source'));
  let plan;
  try {
    plan = await source.call('tasks', 'createPlan', {
      name: '检查更新', kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai', enabled: false,
    });
    clock.set('2026-06-01T02:00Z');
    await source.call('transfer', 'export');
  } finally { await source.close(); }
  const target = await openTaskHost(product, join(root, 'target'));
  try {
    await target.call('transfer', 'import');
    clock.set('2026-06-02T02:00Z');
    const history = at => target.call('tasks', 'planHistory', { id: plan.id, at: Date.parse(at) });
    assert.deepEqual(await history('2026-06-01T01:00Z'), {
      plan: null, due: null, scheduledAt: null, acceptedAt: null, runId: null, status: 'unknown', reason: 'noHistory',
    });
    assert.equal((await history('2026-06-02T01:00Z')).reason, 'paused');
    assert.deepEqual(await target.read('tasks'), []);
  } finally { await target.close(); }
});

test('原目录接管沿用任务标识并补跑，恢复同一备份保留历史，跳过旧工作，从未来开始', { timeout: 10000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'noyau-plan-restore-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const directory = join(root, 'data');
  const clock = planClock('2026-06-01T00:30Z');
  const name = '检查更新';
  const schedule = { name, input: { scope: '日常' }, kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' };
  const product = createPlansProduct(clock);
  product.managementAccess.transfer = { import: 'local' };
  const tags = ['历史'];
  product.modules.push(createTransferModule({
    product: 'plans', file: join(root, 'backup.jsonl'), defaultTags: tags,
    fields: { ...taskHistoryFields(tags), 'checks:check': { runId: tags, checkedAt: tags, result: tags } },
  }));
  let offline = false;
  const tasks = createTasksModule([{
    name, safeToRetry: true,
    async run({ id, input, signal, call }) {
      if (offline) {
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        signal.throwIfAborted();
      }
      await call('checks', 'save', { runId: id, checkedAt: clock.now(), result: input?.scope ?? '已检查' });
    },
  }], { clock });
  product.modules = product.modules.map(module => module.id === 'tasks' ? tasks : module);
  let server = await serve(product, directory, 0);
  const call = (...args) => request(args, server.url);
  const read = module => call(module, 'list');
  async function waitForRun() {
    while (!(await read('tasks')).some(row => row.status === 'running')) await delay(5, undefined, { signal: t.signal });
  }

  let running, completed, plan, check;
  try {
    await call('tasks', 'createPlan', schedule);
    await call('tasks', 'createPlan', { ...schedule, enabled: false });
    clock.set('2026-06-01T01:00Z');
    while (!(await read('checks')).length) await delay(5, undefined, { signal: t.signal });
    [completed] = await waitForSettledTasks(read, t.signal);
    [check] = await read('checks');
    plan = (await call('tasks', 'listPlans')).find(row => row.enabled);
    offline = true;
    running = await call('tasks', 'run', { name });
    await waitForRun();
  } finally { await server.close(); }

  const session = openProduct(product, directory);
  async function post(path, input = null) {
    const response = await session.handle(new Request('http://product/api/modules/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), 'local');
    assert.equal(response.status, 200);
    return (await response.json()).data;
  }
  let pending;
  try {
    pending = await post('tasks/run', { name });
    await post('transfer/export');
  } finally { await session.close(); }

  offline = false;
  clock.set('2026-06-04T03:00Z');
  server = await serve(product, directory, 0);
  try {
    const original = await waitForSettledTasks(read, t.signal);
    const resumed = (await call('tasks', 'listPlans')).find(row => row.enabled);
    assert.equal(resumed.lastScheduledAt, Date.parse('2026-06-04T01:00Z'));
    const ids = [completed.id, running, pending, resumed.lastRunId].sort();
    assert.deepEqual(original.filter(row => row.status === 'completed').map(row => row.id).sort(), ids);
    assert.deepEqual((await read('checks')).map(row => row.runId).sort(), ids);
    await call('transfer', 'import', { replace: true });
    const restored = await read('tasks');
    assert.deepEqual(new Set(restored), new Set([
      completed, { id: running, name, status: 'unconfirmed' }, { id: pending, name, status: 'skipped' },
    ]));
    assert.deepEqual(await read('checks'), [check]);
    const plans = await call('tasks', 'listPlans');
    assert.deepEqual(plans.find(row => row.enabled), { ...plan, nextAt: Date.parse('2026-06-05T01:00Z') });
    assert.equal(plans.find(row => !row.enabled).nextAt, null);
    const history = (id, at) => call('tasks', 'planHistory', { id, at });
    const beforeBackup = await history(plan.id, plan.lastScheduledAt);
    assert.equal(beforeBackup.runId, completed.id);
    assert.equal(beforeBackup.status, 'onTime');
    assert.equal((await history(plans.find(row => !row.enabled).id, plan.lastScheduledAt)).reason, 'paused');
    assert.equal((await history(plan.id, resumed.lastScheduledAt)).status, 'unknown');
    t.diagnostic('接管与恢复对照 ' + JSON.stringify({ original, restored, plans }));
    await server.close();
    server = await serve(product, directory, 0);
    assert.deepEqual(await read('tasks'), restored);
    clock.set('2026-06-05T01:00Z');
    while ((await read('checks')).length < 2) await delay(5, undefined, { signal: t.signal });
    const records = await waitForSettledTasks(read, t.signal);
    const [next, previous] = await read('checks');
    assert.deepEqual(previous, check);
    assert.equal(next.checkedAt, clock.now());
    assert.equal(next.result, '日常');
    assert.ok(!ids.includes(next.runId));
    assert.deepEqual(new Set(records), new Set([...restored, { id: next.runId, name, status: 'completed' }]));
  } finally { await server.close(); }
});

test('整理备份时跨过每日计划时刻，恢复只安排下一天，不补跑整理期间到期的工作', async t => {
  const { defineModel } = require('../src/packages/extension-contract');
  const { openTaskHost } = require('./fixtures/task-host.cjs');
  const root = mkdtempSync(join(tmpdir(), 'noyau-restore-boundary-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const clock = planClock('2026-06-01T00:59:59Z');
  const tags = ['备份'];
  const Setting = defineModel('setting', { name: '' });
  const product = {
    page: join(__dirname, 'fixtures/management-page'),
    managementAccess: { tasks: { createPlan: 'local', listPlans: 'local' }, transfer: { preview: 'local', import: 'local' } },
    modules: [
      createTasksModule([{ name: '检查', run() {} }], { clock }),
      {
        id: 'settings', models: [Setting],
        operations: { create(_, use) { use(Setting).create({ name: '测试' }); } },
        async afterRestore() {
          await delay(1);
          clock.set('2026-06-01T01:00:05Z');
        },
      },
      createTransferModule({
        product: 'plans', file: join(root, 'plans.jsonl'), defaultTags: tags, confirmImport: true,
        fields: { ...taskHistoryFields(tags), 'settings:setting': { name: tags } },
      }),
    ],
  };
  const source = await openTaskHost(product, join(root, 'source'));
  try {
    await source.call('tasks', 'createPlan', { name: '检查', kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' });
    await source.call('settings', 'create');
    await source.call('transfer', 'export');
  } finally { await source.close(); }
  const target = await openTaskHost(product, join(root, 'target'));
  try {
    const { token } = await target.call('transfer', 'preview');
    await target.call('transfer', 'import', { token });
    const [plan] = await target.call('tasks', 'listPlans');
    assert.equal(plan.nextAt, Date.parse('2026-06-02T01:00Z'));
    assert.equal(plan.lastRunId, null);
    assert.deepEqual(await target.read('tasks'), []);
  } finally { await target.close(); }
});
