const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { DataDirectoryInUseError, openProduct } = require('../src/packages/core');
const { createTasksModule } = require('../src/packages/tasks');
const { serve } = require('../src/packages/server');
const { request } = require('./fixtures/task-host.cjs');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { chromium } = require('playwright-core');
const { createPlansProduct } = require('../src/examples/plans/product.cjs');
const { planClock } = require('./fixtures/plan-clock.cjs');

const daily = { name: '检查更新', kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' };
const access = { listPlans: 'local', createPlan: 'local', updatePlan: 'local', pausePlan: 'local',
  enablePlan: 'local', deletePlan: 'local', run: 'local' };

function directoryFor(t) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-plans-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const page = join(root, 'page');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<!doctype html>');
  return { page, directory: join(root, 'data') };
}

function open(t, clock, grants = access) {
  let session;
  t.after(() => session?.close());
  const { directory, page } = directoryFor(t);
  const tasks = createTasksModule([{ name: daily.name, run() {} }], { clock });
  const product = { page, modules: [tasks], managementAccess: { tasks: grants } };
  session = openProduct(product, directory);
  const call = async (operation, input = null, expected = 200, entry = 'local') => {
    const response = await session.handle(new Request('http://product/api/modules/tasks/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), entry);
    assert.equal(response.status, expected, operation);
    if (expected === 200) return (await response.json()).data;
  };
  return { call, session, product, directory };
}

test('本机为同一任务创建多条每日计划，按所选时区核对下次执行时间，未授权入口不能管理', async t => {
  const { call } = open(t, planClock('2026-06-01T00:00Z'), { createPlan: 'local', listPlans: 'guest' });
  const first = await call('createPlan', daily);
  const second = await call('createPlan', { ...daily, timeZone: 'UTC' });
  assert.ok(first.id && second.id && first.id !== second.id);
  assert.deepEqual(first, { ...daily, id: first.id, enabled: true, nextAt: Date.parse('2026-06-01T01:00Z'), lastRunId: null });
  assert.equal(second.nextAt, Date.parse('2026-06-01T09:00Z'));
  await call('createPlan', daily, 403, 'guest');
  await call('createPlan', { ...daily, timeZone: 'No/Zone' }, 400);
  await call('createPlan', { ...daily, time: '24:00' }, 400);
  await call('createPlan', { ...daily, name: '不存在' }, 400);
  assert.deepEqual(await call('listPlans', null, 200, 'guest'), [first, second]);
});

test('暂停期间可以改时区和时刻，重新启用只安排未来，删除后不能再启用', async t => {
  const clock = planClock('2026-06-01T00:00Z');
  const { call } = open(t, clock);
  const { id } = await call('createPlan', daily);
  const second = await call('createPlan', { ...daily, enabled: false });
  assert.equal(second.nextAt, null);
  assert.equal((await call('pausePlan', { id })).nextAt, null);
  const edited = await call('updatePlan', { id, kind: 'daily', timeZone: 'UTC', time: '07:30' });
  assert.equal(edited.enabled, false);
  clock.set('2026-06-03T07:30Z');
  const active = await call('enablePlan', { id });
  assert.deepEqual(active, { ...edited, enabled: true, nextAt: Date.parse('2026-06-04T07:30Z') });
  const revised = await call('updatePlan', { id, kind: 'daily', timeZone: 'Asia/Shanghai', time: '16:00' });
  assert.equal(revised.nextAt, Date.parse('2026-06-03T08:00Z'));
  assert.equal(await call('deletePlan', { id }), true);
  await call('enablePlan', { id }, 400);
  assert.deepEqual(await call('listPlans'), [second]);
  assert.deepEqual(await call('list'), []);
});

async function completed(call, expected, signal) {
  while (true) {
    const tasks = await call('list');
    if (tasks.filter(task => task.status === 'completed').length >= expected) return tasks;
    await delay(5, undefined, { signal });
  }
}

test('手动运行保留计划时间，未就绪时只受理，删除计划后仍以原标识执行', { timeout: 5000 }, async t => {
  const clock = planClock('2026-06-01T00:00Z');
  const { call, session, product, directory } = open(t, clock);
  const plan = await call('createPlan', daily);
  await call('run', { name: daily.name }, 403, 'guest');
  await call('run', { name: '不存在' }, 400);
  const id = await call('run', { name: daily.name });
  assert.deepEqual(await call('listPlans'), [plan]);
  assert.throws(() => openProduct(product, directory), DataDirectoryInUseError);
  clock.set('2026-06-01T01:00Z');
  assert.deepEqual(await call('listPlans'), [plan]);
  await call('deletePlan', { id: plan.id });
  assert.deepEqual(await call('list'), [{ id, name: daily.name, status: 'pending' }]);
  session.startBackground();
  assert.deepEqual(await completed(call, 1, t.signal), [{ id, name: daily.name, status: 'completed' }]);
  const another = await call('run', { name: daily.name });
  assert.notEqual(another, id);
  assert.deepEqual((await completed(call, 2, t.signal)).map(row => row.id).sort(), [id, another].sort());
});

test('就绪后不用打开网页，修改计划会重排定时触发，到点受理并推进到明天', { timeout: 3000 }, async t => {
  const clock = planClock('2026-06-01T00:00Z');
  const { session, call } = open(t, clock);
  session.startBackground();
  const { id } = await call('createPlan', { ...daily, time: '15:00' });
  await call('updatePlan', { ...daily, id });
  clock.set('2026-06-01T00:59:59.999Z');
  assert.deepEqual(await call('list'), []);
  clock.set('2026-06-01T01:00Z');
  const [record] = await completed(call, 1, t.signal);
  assert.deepEqual(await call('listPlans'), [{ ...daily, id, enabled: true,
    nextAt: Date.parse('2026-06-02T01:00Z'), lastRunId: record.id }]);
  await call('pausePlan', { id });
  clock.set('2026-06-03T01:30Z');
  await call('enablePlan', { id });
  assert.deepEqual(await call('list'), [record]);
  clock.set('2026-06-04T01:00Z');
  const records = await completed(call, 2, t.signal);
  assert.equal(records.length, 2);
  assert.ok(records.some(run => run.id !== record.id));
});

test('桌面设置上海每天九点，Server 用 UTC 时钟接管后不开网页执行，桌面读回同一任务标识', { timeout: 60000 }, async t => {
  const { directory } = directoryFor(t);
  const desktop = phase => runHostFixture(electron, 'plans-desktop.cjs', [directory, phase]);
  const first = await desktop('create');
  const clock = planClock('2026-06-01T00:59:59Z');
  const server = await serve(createPlansProduct(clock), directory, 0);
  let id;
  try {
    const call = operation => request(['tasks', operation], server.url);
    assert.deepEqual(await call('listPlans'), [first]);
    assert.deepEqual(await call('list'), []);
    clock.set('2026-06-01T01:00Z');
    const [record] = await completed(call, 1, t.signal);
    id = record.id;
    assert.equal(record.name, daily.name);
  } finally { await server.close(); }
  const next = await desktop('inspect');
  assert.deepEqual(next.plans, [{ ...first, nextAt: Date.parse('2026-06-02T01:00Z'), lastRunId: id }]);
  assert.deepEqual(next.tasks, [{ id, name: daily.name, status: 'completed' }]);
  assert.deepEqual(next.checks.map(row => [row.runId, row.checkedAt]), [[id, Date.parse('2026-06-01T01:00Z')]]);
  t.diagnostic('双端接管 ' + JSON.stringify(next));
});

test('本机示例页在 UTC 下创建、修改、暂停、启用、删除上海计划并手动检查', { timeout: 30000 }, async t => {
  const { directory } = directoryFor(t);
  const clock = planClock('2026-06-01T00:30Z');
  const server = await serve(createPlansProduct(clock), directory, 0);
  try {
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
      const page = await browser.newPage({ timezoneId: 'UTC' });
      page.setDefaultTimeout(3500);
      const button = name => page.getByRole('button', { name, exact: true });
      const rows = page.getByRole('listitem');
      await page.goto(server.url);
      await button('新建计划').click();
      await rows.filter({ hasText: 'Asia/Shanghai' }).getByText('已启用').waitFor();
      await rows.getByText(/2026.*6.*1.*09:00/).waitFor();
      await button('修改').click();
      await page.getByLabel('每日时刻').fill('10:00');
      await button('保存修改').click();
      await rows.getByText(/2026.*6.*1.*10:00/).waitFor();
      await button('暂停').click();
      await rows.getByText('已暂停').waitFor();
      await button('启用').click();
      await rows.getByText('已启用').waitFor();
      await button('新建计划').click();
      await rows.nth(1).waitFor();
      await rows.nth(1).getByText('删除').click();
      await rows.nth(1).waitFor({ state: 'detached' });
      await button('立即运行').click();
      await page.getByRole('status').filter({ hasText: /tasks:run\// }).waitFor();
      await page.getByText('发现新版本 2').waitFor();
      assert.equal(await rows.count(), 1);
    } finally { await browser.close(); }
  } finally { await server.close(); }
});

test('默认系统时钟在约定时刻自动受理，未就绪不调度', { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-06-01T00:59:58Z') });
  const { session, call } = open(t);
  const plan = await call('createPlan', daily);
  t.mock.timers.tick(1000);
  assert.deepEqual(await call('list'), []);
  session.startBackground();
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(999);
  assert.deepEqual(await call('list'), []);
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  const [run] = await call('list');
  assert.equal(run?.status, 'completed');
  assert.deepEqual(await call('listPlans'), [{ ...plan, lastRunId: run.id, nextAt: Date.parse('2026-06-02T01:00Z') }]);
});
