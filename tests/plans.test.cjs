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
  assert.deepEqual(first, { ...daily, id: first.id, enabled: true, nextAt: Date.parse('2026-06-01T01:00Z'), catchUp: 'latest', lastRunId: null, lastScheduledAt: null });
  assert.equal(second.nextAt, Date.parse('2026-06-01T09:00Z'));
  await call('createPlan', daily, 403, 'guest');
  await call('planHistory', { id: first.id, at: first.nextAt }, 403, 'guest');
  await call('planHistory', { id: first.id, at: first.nextAt }, 403, 'local');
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

test('未授予页面历史权限时后台仍能查询，不能把未来的安排当作已经到期', { timeout: 5000 }, async t => {
  const { directory, page } = directoryFor(t);
  const clock = planClock('2026-06-01T00:00Z');
  const result = Promise.withResolvers();
  const tasks = createTasksModule([{ name: daily.name, run() {} }], { clock });
  const audit = {
    id: 'audit', operations: {},
    async background({ call }) {
      const { id, nextAt } = await call('tasks', 'createPlan', daily);
      result.resolve(call('tasks', 'planHistory', { id, at: nextAt }));
    },
  };
  const session = openProduct({ page, modules: [tasks, audit] }, directory);
  try {
    session.startBackground();
    assert.deepEqual(await result.promise, {
      plan: null, due: null, scheduledAt: null, acceptedAt: null, runId: null, status: 'unknown', reason: 'noHistory',
    });
  } finally { await session.close(); }
});

test('按原时区查准时受理的计划，修改排期后仍能核对任务标识和受理时间', { timeout: 5000 }, async t => {
  const clock = planClock('2026-06-01T00:00Z');
  const { call, session } = open(t, clock, { ...access, planHistory: 'local' });
  session.startBackground();
  const { id, nextAt: at } = await call('createPlan', { ...daily, input: '日常' });
  clock.set('2026-06-01T01:00Z');
  const [run] = await completed(call, 1, t.signal);
  await call('updatePlan', { id, ...daily, timeZone: 'UTC' });
  await call('planHistory', { id, at }, 403, 'guest');
  for (const invalid of [null, { id }, { at }, { id, at: '09:00' }, { id, at: 1e30 }, { id, at: 12.5 }]) {
    await call('planHistory', invalid, 400);
  }
  const history = await call('planHistory', { id, at });
  assert.deepEqual(history, {
    plan: { id, ...daily, enabled: true, catchUp: 'latest' },
    due: true, scheduledAt: at, acceptedAt: at, runId: run.id, status: 'onTime', reason: 'onTime',
  });
  assert.deepEqual(await call('list'), [run]);
});

test('暂停、修改、重新启用和删除后按当时安排查询，未受理的到期时间不推断停机', async t => {
  const clock = planClock('2026-06-01T00:00Z');
  const { call } = open(t, clock, { ...access, planHistory: 'local' });
  const { id } = await call('createPlan', daily);
  const history = at => call('planHistory', { id, at: Date.parse(at) });
  const plan = { id, ...daily, enabled: true, catchUp: 'latest' };
  const empty = { scheduledAt: null, acceptedAt: null, runId: null };
  clock.set('2026-06-01T02:00Z');
  assert.deepEqual(await history('2026-06-01T09:00+08:00'), {
    ...empty, scheduledAt: Date.parse('2026-06-01T01:00Z'), plan, due: true, status: 'unknown', reason: 'unrecorded',
  });
  await call('pausePlan', { id });
  clock.set('2026-06-02T02:00Z');
  await call('updatePlan', { id, ...daily, timeZone: 'UTC' });
  clock.set('2026-06-03T00:00Z');
  await call('enablePlan', { id });
  clock.set('2026-06-03T11:00Z');
  await call('deletePlan', { id });
  assert.deepEqual(await history('2026-06-02T09:00+08:00'), {
    ...empty, scheduledAt: Date.parse('2026-06-02T01:00Z'), plan: { ...plan, enabled: false },
    due: false, status: 'skipped', reason: 'paused',
  });
  assert.equal((await history('2026-06-02T09:00Z')).plan.enabled, false);
  assert.deepEqual(await history('2026-06-03T09:00+08:00'), {
    ...empty, plan: { ...plan, timeZone: 'UTC' }, due: false, status: 'notDue', reason: 'offSchedule',
  });
  assert.deepEqual(await history('2026-05-31T09:00+08:00'), {
    ...empty, plan: null, due: null, status: 'unknown', reason: 'noHistory',
  });
  assert.deepEqual(await call('list'), []);
});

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
    catchUp: 'latest', nextAt: Date.parse('2026-06-02T01:00Z'), lastScheduledAt: Date.parse('2026-06-01T01:00Z'), lastRunId: record.id }]);
  await call('pausePlan', { id });
  clock.set('2026-06-03T01:30Z');
  await call('enablePlan', { id });
  assert.deepEqual(await call('list'), [record]);
  clock.set('2026-06-04T01:00Z');
  const records = await completed(call, 2, t.signal);
  assert.equal(records.length, 2);
  assert.ok(records.some(run => run.id !== record.id));
});

function desktop(directory, at, schedules = [], advanceTo = '') {
  return runHostFixture(electron, 'plans-desktop.cjs', [directory, at, JSON.stringify(schedules), advanceTo]);
}

test('桌面设置上海每天九点，Server 用 UTC 时钟接管后不开网页执行，桌面读回同一任务标识', { timeout: 60000 }, async t => {
  const { directory } = directoryFor(t);
  const { plans: [first] } = await desktop(directory, '2026-06-01T08:30+08:00', [daily]);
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
  const next = await desktop(directory, '2026-06-01T09:30+08:00');
  assert.deepEqual(next.plans, [{ ...first, nextAt: Date.parse('2026-06-02T01:00Z'), lastScheduledAt: first.nextAt, lastRunId: id }]);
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
  assert.deepEqual(await call('listPlans'), [{ ...plan, lastRunId: run.id, lastScheduledAt: plan.nextAt, nextAt: Date.parse('2026-06-02T01:00Z') }]);
});

const weekly = { ...daily, kind: 'weekly', weekdays: [1, 3], time: '06:00' };

test('本机为同一任务选择每周多天，按上海日期跨周排期，暂停后可以修改并重新启用', async t => {
  const clock = planClock('2026-05-31T21:59Z');
  const { call } = open(t, clock);
  await call('createPlan', weekly, 403, 'guest');
  for (const weekdays of [undefined, [], [0], [8], [2.1], ['1'], [1, 1]]) {
    await call('createPlan', { ...weekly, weekdays }, 400);
  }
  const plan = await call('createPlan', weekly);
  assert.deepEqual(plan, { ...weekly, id: plan.id, enabled: true, nextAt: Date.parse('2026-05-31T22:00Z'), catchUp: 'latest', lastRunId: null, lastScheduledAt: null });
  const id = plan.id;
  await call('pausePlan', { id });
  const revised = await call('updatePlan', { ...weekly, id, time: '07:00', weekdays: [7] });
  assert.deepEqual(revised, { ...plan, enabled: false, nextAt: null, time: '07:00', weekdays: [7] });
  clock.set('2026-06-06T23:00Z');
  assert.equal((await call('enablePlan', { id })).nextAt, Date.parse('2026-06-13T23:00Z'));
  assert.equal(await call('deletePlan', { id }), true);
  assert.deepEqual(await call('listPlans'), []);
});

test('夏令时跳过当地时刻，每日和每周计划都在首个有效时刻触发', { timeout: 5000 }, async t => {
  const clock = planClock('2026-03-08T06:55Z');
  const { session, call } = open(t, clock);
  session.startBackground();
  const schedule = { ...daily, time: '02:45', timeZone: 'America/New_York' };
  const first = await call('createPlan', schedule);
  const second = await call('createPlan', { ...schedule, kind: 'weekly', weekdays: [7] });
  const due = Date.parse('2026-03-08T07:00Z');
  assert.deepEqual([first.nextAt, second.nextAt], [due, due]);
  clock.set('2026-03-08T07:00Z');
  const records = await completed(call, 2, t.signal);
  const plans = await call('listPlans');
  assert.deepEqual(plans.map(plan => plan.lastRunId).sort(), records.map(record => record.id).sort());
  assert.deepEqual(plans.map(plan => plan.nextAt), [Date.parse('2026-03-09T06:45Z'), Date.parse('2026-03-15T06:45Z')]);
});

test('夏令时结束的两个 02:30 之间重新接管，每日和每周计划都只在第一次触发', { timeout: 5000 }, async t => {
  const clock = planClock('2026-10-25T00:29Z');
  const { directory } = directoryFor(t);
  let server = await serve(createPlansProduct(clock), directory, 0);
  const call = (op, input) => request(['tasks', op, input], server.url);
  try {
    const schedule = { ...daily, time: '02:30', timeZone: 'Europe/Berlin' };
    await call('createPlan', schedule);
    await call('createPlan', { ...schedule, kind: 'weekly', weekdays: [7] });
    const due = Date.parse('2026-10-25T00:30Z');
    assert.deepEqual((await call('listPlans')).map(plan => plan.nextAt), [due, due]);
    clock.set('2026-10-25T00:30Z');
    const first = await completed(call, 2, t.signal);
    assert.equal(first.length, 2);
    await server.close();
    clock.set('2026-10-25T01:10Z');
    server = await serve(createPlansProduct(clock), directory, 0);
    const plans = await call('listPlans');
    assert.deepEqual(plans.map(plan => plan.nextAt), [Date.parse('2026-10-26T01:30Z'), Date.parse('2026-11-01T01:30Z')]);
    assert.deepEqual(plans.map(plan => plan.lastRunId).sort(), first.map(task => task.id).sort());
    clock.set('2026-10-25T01:30Z');
    assert.deepEqual(await call('list'), first);
    clock.set('2026-10-26T01:30Z');
    assert.equal((await completed(call, 3, t.signal)).length, 3);
    const checks = await request(['checks'], server.url);
    assert.deepEqual(checks.map(check => check.checkedAt), [Date.parse('2026-10-26T01:30Z'), due, due]);
  } finally { await server.close(); }
});

test('固定间隔以指定起点为首次触发，手动运行和重新启用都不改变节奏', { timeout: 5000 }, async t => {
  const clock = planClock('2026-06-01T00:02Z');
  const { session, call } = open(t, clock);
  const startAt = Date.parse('2026-06-01T00:03Z');
  const schedule = { kind: 'interval', name: daily.name, startAt, intervalMs: 600_000 };
  await call('createPlan', schedule, 403, 'guest');
  for (const invalid of [{ intervalMs: 0 }, { intervalMs: -1 }, { intervalMs: 1.5 }, { intervalMs: '500' },
    { startAt: undefined }, { startAt: '03:00' }, { startAt: 1e30 }, { intervalMs: 1e30 }, { intervalMs: Number.MAX_SAFE_INTEGER }]) {
    await call('createPlan', { ...schedule, ...invalid }, 400);
  }
  session.startBackground();
  const { id } = await call('createPlan', schedule);
  const plan = { ...schedule, id, enabled: true, nextAt: startAt, catchUp: 'latest', lastRunId: null, lastScheduledAt: null };
  assert.deepEqual(await call('listPlans'), [plan]);
  clock.set('2026-06-01T00:03Z');
  const [first] = await completed(call, 1, t.signal);
  clock.set('2026-06-01T00:09Z');
  const manual = await call('run', { name: daily.name });
  assert.notEqual(manual, first.id);
  assert.deepEqual(await call('listPlans'), [{ ...plan, lastRunId: first.id, lastScheduledAt: plan.nextAt, nextAt: Date.parse('2026-06-01T00:13Z') }]);
  await call('pausePlan', { id });
  clock.set('2026-06-01T00:33Z');
  assert.equal((await call('enablePlan', { id })).nextAt, Date.parse('2026-06-01T00:43Z'));
  const updated = await call('updatePlan', { id, ...schedule, intervalMs: 420_000 });
  assert.equal(updated.nextAt, Date.parse('2026-06-01T00:38Z'));
  clock.set('2026-06-01T00:38Z');
  assert.equal((await completed(call, 3, t.signal)).length, 3);
  assert.equal((await call('listPlans'))[0].nextAt, Date.parse('2026-06-01T00:45Z'));
  assert.equal(await call('deletePlan', { id }), true);
  assert.deepEqual(await call('listPlans'), []);
});

test('本机页面能选择每周日期，并将同一计划改成有 UTC 起点的固定间隔', { timeout: 30000 }, async t => {
  const { directory } = directoryFor(t);
  const clock = planClock('2026-05-31T21:59Z');
  const server = await serve(createPlansProduct(clock), directory, 0);
  try {
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
      const page = await browser.newPage({ timezoneId: 'UTC' });
      page.setDefaultTimeout(3500);
      const rows = page.getByRole('listitem');
      const kind = page.getByLabel('计划类型');
      await page.goto(server.url);
      const catchUp = page.getByLabel('错过执行时间时');
      assert.equal(await catchUp.inputValue(), 'latest');
      await catchUp.selectOption('skip');
      await kind.selectOption('weekly');
      await page.getByLabel('周一', { exact: true }).check();
      await page.getByLabel('周三', { exact: true }).check();
      await page.getByLabel('每周时刻').fill('06:00');
      await page.getByText('新建计划').click();
      await rows.getByText(/每周一、周三.*06:00.*Asia\/Shanghai/).waitFor();
      await rows.getByText(/下次执行.*2026.*6.*1.*06:00/).waitFor();
      const [plan] = await request(['tasks', 'listPlans'], server.url);
      assert.deepEqual(plan.weekdays, [1, 3]);
      assert.equal(plan.catchUp, 'skip');
      await rows.getByText('错过时跳过').waitFor();
      await rows.getByText('修改').click();
      assert.equal(await page.getByLabel('周三', { exact: true }).isChecked(), true);
      assert.equal(await catchUp.inputValue(), 'skip');
      await catchUp.selectOption('latest');
      await kind.selectOption('interval');
      await page.getByLabel('起点（UTC）').fill('2026-05-31T21:30');
      await page.getByLabel('间隔（秒）').fill('600');
      await page.getByText('保存修改').click();
      await rows.getByText(/每 600 秒/).waitFor();
      await rows.getByText('错过时补最近一次').waitFor();
      await rows.getByText(/下次执行.*22:00.*UTC/).waitFor();
      const [updated] = await request(['tasks', 'listPlans'], server.url);
      assert.deepEqual(updated, { id: plan.id, name: plan.name, kind: 'interval', enabled: true,
        startAt: Date.parse('2026-05-31T21:30Z'), intervalMs: 600_000,
        nextAt: Date.parse('2026-05-31T22:00Z'), catchUp: 'latest', lastRunId: null, lastScheduledAt: null });
      await rows.getByText('修改').click();
      assert.equal(await page.getByLabel('起点（UTC）').inputValue(), '2026-05-31T21:30');
      await page.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal(await kind.inputValue(), 'daily');
    } finally { await browser.close(); }
  } finally { await server.close(); }
});

test('桌面与 UTC 时钟的 Server 双向接管，上海每周计划和固定间隔按原时间触发', { timeout: 60000 }, async t => {
  const { directory } = directoryFor(t);
  const interval = { name: daily.name, kind: 'interval', startAt: Date.parse('2026-05-30T06:00+08:00'), intervalMs: 172_800_000 };
  const first = await desktop(directory, '2026-06-01T05:50+08:00', [weekly, interval]);
  const monday = Date.parse('2026-05-31T22:00Z');
  const wednesday = Date.parse('2026-06-02T22:00Z');
  assert.deepEqual(first.plans.map(plan => plan.nextAt), [monday, monday]);
  const clock = planClock('2026-05-31T21:59Z');
  const server = await serve(createPlansProduct(clock), directory, 0);
  let ids;
  try {
    const call = operation => request(['tasks', operation], server.url);
    assert.deepEqual(await call('listPlans'), first.plans);
    clock.set('2026-05-31T22:00Z');
    ids = (await completed(call, 2, t.signal)).map(run => run.id).sort();
    const plans = await call('listPlans');
    assert.deepEqual(plans.map(plan => plan.nextAt), [wednesday, wednesday]);
    assert.deepEqual(plans.map(plan => plan.lastRunId).sort(), ids);
  } finally { await server.close(); }
  const next = await desktop(directory, '2026-06-03T05:40+08:00', [], '2026-06-03T06:00+08:00');
  assert.deepEqual(next.checks.map(check => check.checkedAt), [wednesday, wednesday, monday, monday]);
  assert.deepEqual(next.checks.slice(2).map(check => check.runId).sort(), ids);
  assert.deepEqual(next.plans.map(plan => plan.lastRunId).sort(), next.checks.slice(0, 2).map(check => check.runId).sort());
  const [fixed, calendar] = next.plans;
  assert.deepEqual(fixed, { ...interval, id: first.plans.find(plan => plan.kind === 'interval').id,
    enabled: true, catchUp: 'latest', lastScheduledAt: wednesday, lastRunId: fixed.lastRunId, nextAt: Date.parse('2026-06-04T22:00Z') });
  assert.deepEqual(calendar, { ...weekly, id: first.plans.find(plan => plan.kind === 'weekly').id,
    enabled: true, catchUp: 'latest', lastScheduledAt: wednesday, lastRunId: calendar.lastRunId, nextAt: Date.parse('2026-06-07T22:00Z') });
  t.diagnostic('每周和固定间隔双端接管 ' + JSON.stringify(next));
});

test('上海每天九点停机三天，UTC 的 Server 接管只补当天一次，重启保留任务标识', { timeout: 60000 }, async t => {
  const { directory } = directoryFor(t);
  const initial = await desktop(directory, '2026-06-01T11:00+08:00', [daily, { ...daily, catchUp: 'skip' }]);
  const clock = planClock('2026-06-04T03:00Z');
  const product = createPlansProduct(clock);
  let server = await serve(product, directory, 0);
  const call = operation => request(['tasks', operation], server.url);
  try {
    const [record] = await completed(call, 1, t.signal);
    const plans = await call('listPlans');
    const latest = plans.find(plan => plan.catchUp === 'latest');
    const skipped = plans.find(plan => plan.catchUp === 'skip');
    assert.equal(latest.lastScheduledAt, Date.parse('2026-06-04T01:00Z'));
    assert.equal(latest.lastRunId, record.id);
    assert.equal(skipped.lastRunId, null);
    assert.equal(skipped.lastScheduledAt, null);
    const tomorrow = Date.parse('2026-06-05T01:00Z');
    assert.deepEqual(plans.map(plan => plan.nextAt), [tomorrow, tomorrow]);
    assert.deepEqual(plans.map(plan => plan.id).sort(), initial.plans.map(plan => plan.id).sort());
    await server.close();
    server = await serve(product, directory, 0);
    assert.deepEqual(await call('list'), [record]);
    assert.deepEqual(await call('listPlans'), plans);
    const history = (id, at) => request(['tasks', 'planHistory', { id, at: Date.parse(at) }], server.url);
    const caughtUp = await history(latest.id, '2026-06-04T09:00+08:00');
    assert.deepEqual(caughtUp, {
      plan: { id: latest.id, ...daily, enabled: true, catchUp: 'latest' },
      due: true, scheduledAt: latest.lastScheduledAt, acceptedAt: clock.now(), runId: record.id, status: 'catchUp', reason: 'latest',
    });
    assert.equal((await history(latest.id, '2026-06-03T09:00+08:00')).reason, 'superseded');
    assert.equal((await history(skipped.id, '2026-06-04T09:00+08:00')).reason, 'skip');
    const checks = await request(['checks'], server.url);
    assert.deepEqual(checks.map(row => [row.runId, row.checkedAt]), [[record.id, clock.now()]]);
    t.diagnostic('停机三天后接管 ' + JSON.stringify({ plans, checks, caughtUp }));
    clock.set('2026-06-05T01:00Z');
    assert.equal((await completed(call, 3, t.signal)).length, 3);
  } finally { await server.close(); }
});

test('唤醒后每周与固定间隔各按自己的补跑方式推进，按时触发允许定时器略有延迟', { timeout: 5000 }, async t => {
  const clock = planClock('2026-05-31T21:30Z');
  const { session, call } = open(t, clock, { ...access, planHistory: 'local' });
  session.startBackground();
  const interval = { name: daily.name, kind: 'interval', startAt: Date.parse('2026-05-31T21:45Z'), intervalMs: 3_600_000 };
  await call('createPlan', { ...interval, catchUp: 'all' }, 400);
  const weeklyLatest = await call('createPlan', weekly);
  const hourlyLatest = await call('createPlan', interval);
  const weeklySkip = await call('createPlan', { ...weekly, catchUp: 'skip' });
  const hourlySkip = await call('createPlan', interval);
  await call('updatePlan', { ...interval, id: hourlySkip.id, catchUp: null }, 400);
  await call('updatePlan', { ...interval, id: hourlySkip.id, catchUp: 'skip' });
  assert.equal((await call('updatePlan', { ...weekly, id: weeklySkip.id })).catchUp, 'skip');

  clock.set('2026-06-11T02:17Z');
  const runs = await completed(call, 2, t.signal);
  assert.equal(runs.length, 2);
  const plans = await call('listPlans');
  const find = plan => plans.find(row => row.id === plan.id);
  assert.deepEqual([find(weeklyLatest).lastRunId, find(hourlyLatest).lastRunId].sort(), runs.map(run => run.id).sort());
  assert.equal(find(weeklyLatest).lastScheduledAt, Date.parse('2026-06-09T22:00Z'));
  assert.equal(find(hourlyLatest).lastScheduledAt, Date.parse('2026-06-11T01:45Z'));
  assert.deepEqual(find(weeklySkip), { ...weeklySkip, nextAt: Date.parse('2026-06-14T22:00Z') });
  assert.deepEqual(find(hourlySkip), { ...hourlySkip, catchUp: 'skip', nextAt: Date.parse('2026-06-11T02:45Z') });
  clock.set('2026-06-11T02:45:00.005Z');
  await completed(call, 3, t.signal);
  const next = (await call('listPlans')).find(plan => plan.id === hourlySkip.id);
  assert.equal(next.lastScheduledAt, Date.parse('2026-06-11T02:45Z'));
  assert.equal(next.nextAt, Date.parse('2026-06-11T03:45Z'));
  const history = (plan, at) => call('planHistory', { id: plan.id, at: Date.parse(at) });
  const skipped = { due: true, status: 'skipped', runId: null, acceptedAt: null };
  const weeklyPlan = { id: weeklyLatest.id, ...weekly, enabled: true, catchUp: 'latest' };
  assert.deepEqual(await history(weeklyLatest, '2026-06-02T22:00Z'), {
    ...skipped, plan: weeklyPlan, scheduledAt: Date.parse('2026-06-02T22:00Z'), reason: 'superseded',
  });
  assert.deepEqual(await history(weeklyLatest, '2026-06-03T22:00Z'), {
    plan: weeklyPlan, due: false, scheduledAt: null, acceptedAt: null, runId: null, status: 'notDue', reason: 'offSchedule',
  });
  assert.deepEqual(await history(weeklyLatest, '2026-06-09T22:00Z'), {
    plan: weeklyPlan, due: true, scheduledAt: Date.parse('2026-06-09T22:00Z'), acceptedAt: Date.parse('2026-06-11T02:17Z'),
    runId: find(weeklyLatest).lastRunId, status: 'catchUp', reason: 'latest',
  });
  const hourlyPlan = { id: hourlySkip.id, ...interval, enabled: true, catchUp: 'skip' };
  assert.deepEqual(await history(hourlySkip, '2026-06-11T01:45Z'), {
    ...skipped, plan: hourlyPlan, scheduledAt: Date.parse('2026-06-11T01:45Z'), reason: 'skip',
  });
  assert.deepEqual(await history(hourlySkip, '2026-06-11T02:45Z'), {
    plan: hourlyPlan, due: true, scheduledAt: next.lastScheduledAt, acceptedAt: clock.now(),
    runId: next.lastRunId, status: 'onTime', reason: 'timerTolerance',
  });
});
