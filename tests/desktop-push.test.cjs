const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { serve } = require('../src/packages/server');
const { createProduct } = require('../src/examples/desktop-push/product.cjs');
const { request } = require('./fixtures/task-host.cjs');
const { createPushModule } = require('../src/packages/push');
const { updates, reminder } = require('./fixtures/reliable-push-save.cjs');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');

const desktop = { channel: 'desktop', target: 'local' };

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-notifications-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return join(root, 'data');
}

test('独立 Server 可以启停桌面通知并核对不可用原因，即时发送只留下本次记录', async t => {
  let server;
  t.after(() => server?.close());
  const directory = await fixture(t);
  server = await serve(createProduct(), directory, 0);
  const push = (operation, input) => request(['push', operation, input], server.url);
  await assert.rejects(push('configure', { ...desktop, target: 'remote' }), /local/);
  await push('configure', desktop);
  await push('setEnabled', { channel: 'desktop', enabled: true });
  const availability = await push('testConnection', { channel: 'desktop' });
  assert.equal(availability.available, false);
  assert.match(availability.reason, /桌面 App/);
  assert.deepEqual(await push('channels'), [{ ...desktop, enabled: true, availability }]);
  const record = await push('send', { ...desktop, message: '仅在本端尝试' });
  assert.deepEqual(record.result, { status: 'unavailable', reason: availability.reason });
  assert.deepEqual(await push('list', desktop), [record]);
  await push('setEnabled', { channel: 'desktop', enabled: false });
  assert.match((await push('testConnection', { channel: 'desktop' })).reason, /停用/);
});

test('桌面渠道不积压待发消息，业务保存和其他渠道的投递正常完成', async t => {
  let server;
  t.after(() => server?.close());
  const directory = await fixture(t);
  const received = [];
  const inbox = {
    id: 'inbox', availability: () => ({ available: true }),
    send(input) {
      received.push(input);
      return { status: 'accepted', receipt: '1' };
    },
  };
  const product = createProduct([inbox]);
  product.modules.push(updates);
  server = await serve(product, directory, 0);
  const push = (operation, input) => request(['push', operation, input], server.url);
  for (const { channel, target } of [desktop, reminder]) {
    await push('configure', { channel, target });
    await push('setEnabled', { channel, enabled: true });
  }
  const reminders = [{ ...reminder, ...desktop }, reminder];
  const [skipped] = await request(['updates', 'save', { episode: 6, reminders }], server.url);
  assert.equal(skipped.result.status, 'skipped');
  assert.match(skipped.result.reason, /即时/);
  assert.equal(skipped.attempts, 0);
  assert.deepEqual(await push('list', desktop), [skipped]);
  assert.deepEqual((await request(['updates', 'read'], server.url)).progress, [6]);
  const deadline = AbortSignal.timeout(5000);
  while ((await push('list', { channel: 'inbox' }))[0].result.status !== 'accepted') {
    await delay(10, undefined, { signal: deadline });
  }
  assert.deepEqual(received, [{ target: reminder.target, message: reminder.message }]);
});

test('关窗驻留期间关闭桌面通知不会重发，点击只唤回原产品窗口', async t => {
  const directory = await fixture(t);
  const result = await runHostFixture(electron, 'desktop-push.cjs', [directory, 'show']);
  assert.deepEqual(result.messages, [['更新提醒', '关闭这条'], ['更新提醒', '打开这条']]);
  assert.deepEqual(result.history.map(item => item.result.status), ['accepted', 'accepted']);
  t.diagnostic(JSON.stringify(result));
});

test('桌面通知失败、没有回执或被停用时，已保存的内容与另一条渠道不受影响', async t => {
  const directory = await fixture(t);
  const result = await runHostFixture(electron, 'desktop-push.cjs', [directory, 'failed']);
  assert.deepEqual(result.progress, [6]);
  assert.deepEqual(result.received, ['第 6 集已更新']);
  assert.deepEqual(result.history.map(item => item.result.status).sort(),
    ['failed', 'failed', 'unavailable', 'unconfirmed']);
});

test('Server 接管期间不可用的消息只留下历史，切回桌面后只显示页面新发的通知', async t => {
  const directory = await fixture(t);
  const { history } = await runHostFixture(electron, 'desktop-push.cjs', [directory, 'show']);
  const server = await serve(createProduct(), directory, 0);
  let record;
  try {
    const [channel] = await request(['push', 'channels'], server.url);
    assert.equal(channel.enabled, true);
    assert.equal(channel.availability.available, false);
    record = await request(['push', 'send', { ...desktop, message: '离线时' }], server.url);
    assert.equal(record.result.status, 'unavailable');
  } finally { await server.close(); }
  const page = await runHostFixture(electron, 'desktop-push.cjs', [directory, 'page']);
  assert.match(page.before, /已启用/);
  assert.match(page.disabled, /已停用/);
  assert.match(page.available, /本端可用/);
  assert.match(page.sent, /系统已显示通知/);
  for (const { id } of [...history, record]) assert.ok(page.history.includes(id));
  assert.deepEqual(page.messages, ['切回后手动发送']);
  t.diagnostic(JSON.stringify(page));
});

test('原渠道改为仅即时发送后，接管端也跳过旧版本遗留的待发消息', async t => {
  const directory = await fixture(t);
  const previous = createProduct();
  const push = createPushModule([{
    id: 'desktop', availability: () => ({ available: false, reason: '离线' }), send() {},
  }], { reliable: true, managed: true });
  previous.modules = [updates, { ...push, management: [...push.management, 'list'] }];
  const server = await serve(previous, directory, 0);
  try {
    await request(['push', 'configure', desktop], server.url);
    await request(['push', 'setEnabled', { channel: 'desktop', enabled: true }], server.url);
    const reminders = [{ ...desktop, message: '旧提醒', dedupKey: 'series-6' }];
    const [row] = await request(['updates', 'save', { episode: 6, reminders }], server.url);
    assert.equal(row.result.status, 'pending');
  } finally { await server.close(); }

  const next = createProduct();
  const owner = await serve(next, directory, 0);
  try {
    const list = () => request(['push', 'list', desktop], owner.url);
    const deadline = AbortSignal.timeout(5000);
    let [row] = await list();
    while (!row.result.reason || row.result.reason === '离线') {
      await delay(10, undefined, { signal: deadline });
      [row] = await list();
    }
    assert.equal(row.result.status, 'skipped');
    assert.match(row.result.reason, /即时/);
  } finally { await owner.close(); }
});
