const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');
const { createPlansProduct } = require('../src/examples/plans/product.cjs');
const { openProduct } = require('../src/packages/core');
const { serve } = require('../src/packages/server');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { planClock } = require('./fixtures/plan-clock.cjs');
const { request, waitForSettledTasks } = require('./fixtures/task-host.cjs');

const name = '检查更新';
const morning = '2026-06-01T00:30Z';

function directoryFor(t) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  return join(root, 'data');
}

async function waitForDelivery(read, signal) {
  let records = await read('push');
  while (records.some(row => row.result.status === 'pending')) {
    await delay(10, undefined, { signal });
    records = await read('push');
  }
  return records;
}

test('重复检查同一版本只更新进度，首次发现时向两个目标各发一份提醒', { timeout: 10000 }, async t => {
  const received = [];
  const channel = {
    id: 'inbox',
    availability: () => ({ available: true }),
    send(input, signal, id) {
      received.push({ ...input, id });
      return { status: 'accepted', receipt: input.target + ' 已收' };
    },
  };
  const clock = planClock(morning);
  const server = await serve(createPlansProduct(clock, { channel }), directoryFor(t), 0);
  const call = (...args) => request(args, server.url);
  try {
    const first = await call('tasks', 'run', { name, input: '日常' });
    await waitForSettledTasks(call, t.signal);
    const { attempts } = await call('tasks', 'detail', { id: first });
    assert.deepEqual(attempts[0].progress, { stage: '已保存检查结果', completed: 1, result: '发现新版本 2' });
    clock.set('2026-06-01T00:40Z');
    const later = await call('tasks', 'run', { name, input: '日常' });
    assert.notEqual(later, first);
    await waitForSettledTasks(call, t.signal);
    const { progress, events } = await call('checks', 'updates');
    assert.deepEqual(progress.map(row => [row.track, row.version, row.runId]), [['正式版', 2, later]]);
    assert.deepEqual(events.map(row => [row.track, row.version, row.runId]), [['正式版', 2, first]]);
    assert.deepEqual((await call('checks')).map(row => row.runId), [later, first]);
    const records = await waitForDelivery(call, t.signal);
    assert.deepEqual(records.map(row => row.target).sort(), ['开发组', '测试组']);
    assert.equal(received.length, 2);
    for (const { target, id, attempts, dedupKey, result } of records) {
      assert.equal(attempts, 1);
      assert.equal(dedupKey, '正式版/2');
      assert.deepEqual(result, { status: 'accepted', receipt: target + ' 已收' });
      assert.deepEqual(received.find(row => row.target === target), { target, id, message: '正式版 2 已发布' });
    }
    t.diagnostic('重复检查 ' + JSON.stringify({ progress, events, records, received }));
  } finally { await server.close(); }
});

test('两条到期计划与手动请求按范围合并为一次全量检查，换端不再补跑', { timeout: 10000 }, async t => {
  const directory = directoryFor(t);
  const clock = planClock(morning);
  const product = createPlansProduct(clock);
  const owner = openProduct(product, directory);
  const daily = { name, kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' };
  async function submit(operation, input) {
    const response = await owner.handle(new Request('http://product/api/modules/tasks/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), 'local');
    assert.equal(response.status, 200);
    return (await response.json()).data;
  }
  let id;
  try {
    await submit('createPlan', { ...daily, input: '日常' });
    await submit('createPlan', { ...daily, time: '10:00', input: '日常' });
    id = await submit('run', { name, input: '预览' });
  } finally { await owner.close(); }
  clock.set('2026-06-04T03:00Z');
  const server = await serve(product, directory, 0);
  const call = (...args) => request(args, server.url);
  try {
    const tasks = await waitForSettledTasks(call, t.signal);
    assert.deepEqual(tasks, [{ name, id, status: 'completed' }]);
    const plans = await call('tasks', 'listPlans');
    assert.deepEqual(plans.map(plan => plan.lastRunId), [id, id]);
    assert.deepEqual(plans.map(plan => plan.lastScheduledAt), ['2026-06-04T01:00Z', '2026-06-04T02:00Z'].map(Date.parse));
    assert.deepEqual(plans.map(plan => plan.nextAt), ['2026-06-05T01:00Z', '2026-06-05T02:00Z'].map(Date.parse));
    const { events } = await call('checks', 'updates');
    assert.deepEqual(events.map(row => [row.track, row.version, row.runId]), [['预览版', 3, id], ['正式版', 2, id]]);
    assert.deepEqual((await call('checks')).map(row => row.runId), [id]);
    const records = await waitForDelivery(call, t.signal);
    assert.equal(records.length, 4);
    const sources = await call('tasks', 'sourcePlans', { id });
    assert.deepEqual(sources, plans.map(plan => ({ id: plan.id, at: plan.lastScheduledAt })));
    const messageIds = await call('push', 'messagesForTask', { runId: id });
    assert.deepEqual(messageIds.sort(), records.map(record => record.id).sort());
    for (const message of messageIds) {
      assert.equal(await call('push', 'sourceTask', { id: message }), id);
      const detail = await call('push', 'detail', { id: message });
      assert.equal(detail.attempts[0].result.receipt, detail.record.target + ' 已收');
    }
    t.diagnostic('停机三天后合并 ' + JSON.stringify({ tasks, plans, events, records }));
  } finally { await server.close(); }
});

test('两端交替强退，合并任务沿用原标识，接管只续发待发消息，保留发送结果待确认', { timeout: 180000 }, async t => {
  for (const [owner, next] of [[electron, process.execPath], [process.execPath, electron]]) {
    const directory = directoryFor(t);
    const open = (host, phase) => runHostFixture(host, 'update-reminders.cjs', [directory, phase], phase !== 'resume');
    const waiting = await open(owner, 'waiting');
    const { first, id, plans } = waiting;
    assert.deepEqual(new Set(waiting.tasks), new Set([
      { id: first, name, status: 'running' }, { id, name, status: 'pending' },
    ]));
    assert.deepEqual(plans.map(row => row.lastRunId), [id, id]);
    assert.deepEqual(waiting.updates, { events: [], progress: [] });
    assert.deepEqual(waiting.checks, []);
    assert.deepEqual(waiting.records, []);
    assert.deepEqual(waiting.received, []);
    const before = await open(next, 'before');
    assert.deepEqual(new Set(before.tasks), new Set([
      { id: first, name, status: 'completed' }, { id, name, status: 'running' },
    ]));
    assert.deepEqual(before.updates.progress.map(row => [row.version, row.runId]), [[1, first]]);
    assert.deepEqual(before.updates.events, []);
    assert.deepEqual(before.records, []);
    assert.deepEqual(before.received, []);
    assert.deepEqual(before.checks.map(row => row.runId), [first]);
    const saved = await open(owner, 'saved');
    assert.deepEqual(new Set(saved.tasks), new Set([first, id].map(id => ({ id, name, status: 'completed' }))));
    assert.deepEqual(saved.checks.map(row => row.runId).sort(), [first, id].sort());
    assert.deepEqual(saved.updates.progress.map(row => [row.version, row.runId]), [[2, id], [3, id]]);
    assert.deepEqual(saved.updates.events.map(row => [row.version, row.runId]), [[3, id], [2, id]]);
    assert.equal(saved.records.length, 4);
    assert.ok(saved.records.every(row => row.attempts === 0 && row.result.status === 'pending'));
    assert.deepEqual(saved.received, []);

    const offline = await open(next, 'offline');
    assert.ok(offline.records.every(row => row.attempts === 0 && row.result.reason === '收件箱离线'));
    assert.deepEqual(offline.received, []);
    const sending = await open(owner, 'sending');
    assert.equal(sending.received.length, 1);
    const [uncertain] = sending.received;
    const recovered = await open(next, 'resume');
    const ids = saved.records.map(row => row.id).sort();
    for (const snapshot of [before, saved, offline, sending, recovered]) assert.deepEqual(snapshot.plans, plans);
    for (const snapshot of [offline, sending, recovered]) {
      assert.deepEqual(snapshot.tasks, saved.tasks);
      assert.deepEqual(snapshot.checks, saved.checks);
      assert.deepEqual(snapshot.updates, saved.updates);
      assert.deepEqual(snapshot.records.map(row => row.id).sort(), ids);
    }
    const received = [...sending.received, ...recovered.received];
    assert.deepEqual(received.map(row => row.id).sort(), ids);
    assert.deepEqual(received.map(row => [row.target, row.message]).sort(), [
      ['开发组', '正式版 2 已发布'], ['测试组', '正式版 2 已发布'],
      ['开发组', '预览版 3 已发布'], ['测试组', '预览版 3 已发布'],
    ].sort());
    for (const row of recovered.records) {
      assert.equal(row.attempts, 1);
      assert.equal(row.result.status, row.id === uncertain.id ? 'unconfirmed' : 'accepted');
      assert.deepEqual(received.find(input => input.id === row.id), {
        id: row.id, target: row.target, message: row.dedupKey.replace('/', ' ') + ' 已发布',
      });
    }
    t.diagnostic('强退起点 ' + (owner === electron ? '桌面' : 'Server') + ' ' + JSON.stringify({ id, uncertain, recovered }));
  }
});

test('同一份待发历史在原目录接管时续发，整份恢复时只供核对，未来新版本照常提醒', { timeout: 10000 }, async t => {
  const directory = directoryFor(t);
  const clock = planClock(morning);
  const received = [];
  let online = false;
  let latest = 2;
  const channel = {
    id: 'inbox',
    availability() { return online ? { available: true } : { available: false, reason: '离线' }; },
    send(input, signal, id) {
      received.push({ ...input, id });
      return { status: 'accepted', receipt: input.target + ' 已收' };
    },
  };
  const product = createPlansProduct(clock, {
    backupFile: join(directory, '..', 'backup.jsonl'), channel, readRelease: () => ({ latest }),
  });
  let server = await serve(product, directory, 0);
  const call = (...args) => request(args, server.url);
  const plans = () => call('tasks', 'listPlans');
  const updates = () => call('checks', 'updates');
  let first, saved, pending;
  try {
    await call('tasks', 'createPlan', { name, kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai', input: '日常' });
    first = await call('tasks', 'run', { name });
    await waitForSettledTasks(call, t.signal);
    saved = await updates();
    pending = await call('push');
    assert.equal(pending.length, 2);
    assert.ok(pending.every(row => row.result.status === 'pending'));
    await call('transfer', 'export');
  } finally { await server.close(); }

  online = true;
  clock.set('2026-06-08T03:00Z');
  server = await serve(product, directory, 0);
  try {
    const resumed = await waitForSettledTasks(call, t.signal);
    const [plan] = await plans();
    assert.equal(plan.lastScheduledAt, Date.parse('2026-06-08T01:00Z'));
    assert.deepEqual(resumed.map(row => row.id).sort(), [first, plan.lastRunId].sort());
    const records = await waitForDelivery(call, t.signal);
    assert.equal(records.length, 2);
    assert.ok(records.every(row => row.result.status === 'accepted'));
    assert.deepEqual(received.map(row => row.id).sort(), pending.map(row => row.id).sort());
    t.diagnostic('原目录接管 ' + JSON.stringify({ resumed, records, received }));
  } finally { await server.close(); }

  server = await serve(product, directory, 0);
  try {
    await assert.rejects(call('transfer', 'import', { replace: true }), /预览/);
    const preview = await call('transfer', 'preview');
    assert.deepEqual(preview.skipped.messages.sort(), pending.map(row => row.id).sort());
    assert.deepEqual(preview.skipped.tasks, []);
    assert.deepEqual(preview.rescheduledPlans, [(await plans())[0].id]);
    assert.equal(preview.removed.models['tasks:run'], 2);
    assert.equal(preview.incoming.models['tasks:run'], 1);
    await call('transfer', 'import', { token: preview.token });
    assert.deepEqual(await updates(), saved);
    assert.deepEqual(await call('tasks'), [{ id: first, name, status: 'completed' }]);
    const skipped = await call('push');
    assert.deepEqual(skipped.map(row => row.id).sort(), pending.map(row => row.id).sort());
    assert.ok(skipped.every(row => row.result.status === 'skipped' && row.attempts === 0));
    const [plan] = await plans();
    assert.equal(plan.nextAt, Date.parse('2026-06-09T01:00Z'));
    assert.equal(plan.lastRunId, null);
    latest = 4;
    clock.set('2026-06-09T01:00Z');
    while (!(await plans())[0].lastRunId) await delay(10, undefined, { signal: t.signal });
    const tasks = await waitForSettledTasks(call, t.signal);
    const records = await waitForDelivery(call, t.signal);
    const { events } = await updates();
    assert.equal(tasks.length, 2);
    assert.deepEqual(events.map(row => row.version), [4, 2]);
    assert.equal(events[0].runId, (await plans())[0].lastRunId);
    assert.equal(records.length, 4);
    assert.deepEqual(received.map(row => row.message), ['正式版 2 已发布', '正式版 2 已发布', '正式版 4 已发布', '正式版 4 已发布']);
    t.diagnostic('整份恢复 ' + JSON.stringify({ plan, tasks, events, records, received }));
  } finally { await server.close(); }
});

test('在本机页面设置检查范围，查看首次更新并按目标核对提醒和回执', { timeout: 30000 }, async t => {
  const directory = directoryFor(t);
  const product = createPlansProduct(planClock(morning), { backupFile: join(directory, '..', 'backup.jsonl') });
  const server = await serve(product, directory, 0);
  try {
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(server.url);
      await page.getByLabel('计划检查范围').selectOption('预览');
      await page.getByRole('button', { name: '新建计划' }).click();
      await page.getByRole('listitem').getByText('预览版', { exact: true }).waitFor();
      await page.getByLabel('手动检查范围').selectOption('全量');
      await page.getByRole('button', { name: '立即运行' }).click();
      const events = page.getByRole('table', { name: '更新事件' });
      const history = page.getByRole('table', { name: '提醒记录' });
      await events.getByText('正式版 2').waitFor();
      await events.getByText('预览版 3').waitFor();
      const [task] = await request(['tasks'], server.url);
      assert.equal(await events.getByText(task.id).count(), 2);
      await history.getByText('已接受', { exact: true }).nth(3).waitFor();
      for (const target of ['开发组', '测试组']) {
        assert.equal(await history.getByText(target + ' 已收').count(), 2);
      }
      for (const row of await request(['push'], server.url)) await history.getByText(row.id).waitFor();
      await page.setViewportSize({ width: 375, height: 740 });
      const backup = page.getByRole('region', { name: '备份与恢复' });
      const click = name => backup.getByRole('button', { name }).click();
      await click('导出备份');
      await backup.getByText(/已导出/).waitFor();
      await click('预览恢复');
      await backup.getByText(/将移除.*条记录/).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await click('取消恢复');
      await backup.getByText('已取消恢复').waitFor();
      await click('预览恢复');
      await backup.getByText(/将移除.*条记录/).waitFor();
      await request(['tasks', 'createPlan', { name, kind: 'daily', time: '10:00', timeZone: 'Asia/Shanghai' }], server.url);
      await click('确认整份替换');
      await backup.getByText(/请重新预览/).waitFor();
      await click('预览恢复');
      await click('确认整份替换');
      await backup.getByText(/已恢复/).waitFor();
      assert.equal((await request(['tasks', 'listPlans'], server.url)).length, 1);
    } finally { await browser.close(); }
  } finally { await server.close(); }
});

test('预览列出等待的检查，恢复后保留任务标识但不重放', async t => {
  const directory = directoryFor(t);
  const product = createPlansProduct(planClock(morning), { backupFile: join(directory, '..', 'backup.jsonl') });
  const source = openProduct(product, directory);
  let id;
  try {
    async function call(path, input = null) {
      const response = await source.handle(new Request('http://product/api/modules/' + path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
      }), 'local');
      assert.equal(response.status, 200);
      return (await response.json()).data;
    }
    id = await call('tasks/run', { name });
    await call('transfer/export');
  } finally { await source.close(); }
  const server = await serve(product, directoryFor(t), 0);
  const call = (...args) => request(args, server.url);
  try {
    const { token, skipped } = await call('transfer', 'preview');
    assert.deepEqual(skipped.tasks, [id]);
    await call('transfer', 'import', { token });
    assert.deepEqual(await call('tasks'), [{ id, name, status: 'skipped' }]);
    assert.deepEqual(await call('checks'), []);
  } finally { await server.close(); }
});
