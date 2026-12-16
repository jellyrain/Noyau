const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { build } = require('vite');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { serve } = require('../src/packages/server');
const { updates, reminder } = require('./fixtures/reliable-push-save.cjs');
const { request } = require('./fixtures/task-host.cjs');
const { openProduct } = require('../src/packages/core');
const { createPushModule } = require('../src/packages/push');
const { createOneBotChannel } = require('../src/packages/push-qq-onebot');

const page = join(__dirname, '../src/examples/notes/dist/ui/vue');
const inbox = {
  id: 'inbox',
  availability: () => ({ available: true }),
  send: () => ({ status: 'accepted', receipt: '42' }),
};
const qq = { channel: 'qq-onebot', target: { group_id: 456 } };
const team = { channel: 'inbox', target: '值班组' };
const manage = { channels: 'local', configure: 'local', setEnabled: 'local' };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'noyau-push-management-'));
  let session;
  t.after(async () => {
    await session?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  async function open(channels, access = manage) {
    await session?.close();
    session = openProduct({
      page, modules: [createPushModule(channels, { managed: true })],
      managementAccess: { push: access },
    }, directory);
  }
  function post(operation, input = null, entry = 'local') {
    return session.handle(new Request('http://product/api/modules/push/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), entry);
  }
  async function call(operation, input, entry) {
    const response = await post(operation, input, entry);
    assert.equal(response.status, 200, operation);
    return (await response.json()).data;
  }
  return { call, post, open };
}

test('独立配置、启停自写渠道和 OneBot，接管原资料保留目标并重新检查本端可用性', async t => {
  const { open, call } = await fixture(t);
  await open([inbox, createOneBotChannel({ baseUrl: 'http://127.0.0.1:5700' })]);
  assert.deepEqual((await call('channels')).map(item => item.channel), ['inbox', 'qq-onebot']);
  assert.deepEqual(await call('configure', team), { ...team, enabled: false });
  await call('configure', { channel: qq.channel, target: { user_id: 123 } });
  for (const channel of ['inbox', 'qq-onebot']) await call('setEnabled', { channel, enabled: true });
  assert.deepEqual(await call('configure', qq), { ...qq, enabled: true });
  await call('setEnabled', { channel: team.channel, enabled: false });
  assert.deepEqual(await call('channels'), [
    { ...team, enabled: false, availability: { available: false, reason: '渠道已停用' } },
    { ...qq, enabled: true, availability: { available: true } },
  ]);
  await open([inbox, createOneBotChannel({ baseUrl: '' })]);
  const [disabled, offline] = await call('channels');
  assert.deepEqual(disabled, { ...team, enabled: false, availability: { available: false, reason: '渠道已停用' } });
  assert.deepEqual(offline.target, qq.target);
  assert.equal(offline.enabled, true);
  assert.equal(offline.availability.available, false);
  assert.match(offline.availability.reason, /服务地址/);
});

async function oneBot(t, handle) {
  const server = createServer(async (request, response) => {
    let text = '';
    request.setEncoding('utf8');
    for await (const chunk of request) text += chunk;
    handle(request, response, JSON.parse(text));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  return createOneBotChannel({ baseUrl: 'http://127.0.0.1:' + server.address().port + '/bot', token: 'test-token' });
}

test('独立授权连接检查，OneBot 核对登录状态，自写渠道可报告本端连接失败，全程没有测试消息', async t => {
  const { open, post, call } = await fixture(t);
  const requests = [];
  let connected = true;
  const bot = await oneBot(t, (request, response, body) => {
    requests.push([request.url, request.headers.authorization, body]);
    if (!connected) return response.writeHead(401).end();
    response.end(JSON.stringify({ status: 'ok', retcode: 0, data: { online: true, good: true } }));
  });
  await open([bot, { ...inbox, testConnection: () => ({ available: false, reason: '收件箱离线' }) }],
    { ...manage, testConnection: 'local' });
  for (const config of [team, qq]) {
    await call('configure', config);
    await call('setEnabled', { channel: config.channel, enabled: true });
  }
  const probe = { channel: qq.channel };
  assert.equal((await post('testConnection', probe, 'guest')).status, 403);
  assert.equal((await post('testConnection', { ...probe, baseUrl: 'https://invalid.invalid' })).status, 400);
  assert.equal((await post('configure', { ...qq, target: { ...qq.target, token: 'secret' } })).status, 400);
  assert.equal((await post('configure', { ...qq, target: { user_id: 1, group_id: 2 } })).status, 400);
  assert.equal((await post('configure', { ...qq, baseUrl: 'https://invalid.invalid' })).status, 400);
  assert.deepEqual(requests, []);
  assert.deepEqual(await call('testConnection', { channel: team.channel }), { available: false, reason: '收件箱离线' });
  assert.deepEqual(await call('testConnection', probe), { available: true });
  assert.deepEqual(requests, [['/bot/get_status', 'Bearer test-token', {}]]);
  connected = false;
  const result = await call('testConnection', probe);
  assert.equal(result.available, false);
  assert.match(result.reason, /401/);
  assert.deepEqual(await call('list'), []);
});

test('测试发送和即时发送服从各自授权及已保存的目标，按渠道和原目标核对回执', async t => {
  const { open, post, call } = await fixture(t);
  const delivered = [];
  const bot = await oneBot(t, (request, response, body) => {
    const { message } = body;
    if (message === '拒绝') {
      return response.end(JSON.stringify({ status: 'failed', retcode: 100, wording: '拒绝 Bearer test-token' }));
    }
    delivered.push([request.url, body.group_id, message]);
    if (message === '断线') return request.socket.destroy();
    response.end(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: 123 } }));
  });
  await open([bot, { ...inbox, send(input) {
    delivered.push(input);
    return { status: 'accepted', receipt: '42' };
  } }], { ...manage, send: 'local', testSend: 'guest' });
  for (const config of [team, qq]) {
    await call('configure', config);
    await call('setEnabled', { channel: config.channel, enabled: true });
  }
  const other = { channel: qq.channel, target: { group_id: 789 } };
  const sample = { channel: qq.channel, message: '测试' };
  assert.equal((await post('configure', other, 'guest')).status, 403);
  assert.equal((await post('testConnection', qq)).status, 403);
  assert.equal((await post('send', { ...sample, ...qq }, 'guest')).status, 403);
  assert.equal((await post('testSend', { ...sample, ...other })).status, 400);
  assert.equal((await post('send', { ...sample, ...other })).status, 400);
  assert.deepEqual(delivered, []);
  const accepted = await call('testSend', sample, 'guest');
  const denied = await call('testSend', { ...sample, message: '拒绝' });
  const unknown = await call('testSend', { ...sample, message: '断线' });
  assert.deepEqual(accepted.result, { status: 'accepted', receipt: '123' });
  assert.equal(denied.result.status, 'failed');
  assert.doesNotMatch(denied.result.reason, /test-token/);
  assert.equal(unknown.result.status, 'unconfirmed');
  const normal = await call('send', { ...team, message: '业务' });
  await call('configure', other);
  assert.equal((await post('send', { ...sample, ...qq })).status, 400);
  await call('setEnabled', { channel: qq.channel, enabled: false });
  for (const operation of ['send', 'testSend']) {
    const record = await call(operation, operation === 'send' ? { ...other, message: '业务' } : sample);
    assert.deepEqual(record.result, { status: 'unavailable', reason: '渠道已停用' });
  }
  assert.deepEqual(delivered, [
    ['/bot/send_group_msg', 456, '测试'], ['/bot/send_group_msg', 456, '断线'],
    { target: '值班组', message: '业务' },
  ]);
  assert.deepEqual(await call('list', { channel: 'inbox' }), [normal]);
  assert.deepEqual(new Set(await call('list', qq)), new Set([accepted, denied, unknown]));
  assert.equal((await call('list', { target: other.target })).length, 2);
  assert.doesNotMatch(JSON.stringify(await call('list')), /test-token/);
});

test('桌面产品页可测试连接但禁止发送，Server 接管后可测试发送并重新判断当前端状态', { timeout: 40000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'noyau-push-page-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const directory = join(root, 'data');
  const ui = join(root, 'ui');
  await build({
    root: join(__dirname, '../src/examples/push'), logLevel: 'error', configFile: false,
    resolve: { alias: {
      '@rain-noyau/push/client': join(__dirname, '../src/packages/push/dist/client.mjs'),
      '@rain-noyau/extension-contract/client': join(__dirname, '../src/packages/extension-contract/dist/client.mjs'),
    } },
    build: { outDir: ui },
  });
  const desktop = await runHostFixture(electron, 'push-management.cjs', [directory, ui]);
  assert.deepEqual(desktop.config, { ...team, enabled: false });
  assert.deepEqual(desktop.enabled, { ...team, enabled: true });
  assert.deepEqual(desktop.probe, { available: true });
  assert.match(desktop.sent, /^403/);
  assert.deepEqual(desktop.received, []);
  assert.deepEqual(desktop.history, []);
  const offline = { available: false, reason: '当前机器没有收件箱' };
  const server = await serve({
    page: ui, modules: [createPushModule([{ ...inbox, availability: () => offline }], { managed: true })],
    managementAccess: { push: { channels: 'local', testSend: 'local' } },
  }, directory, 0);
  try {
    const call = (...args) => request(['push', ...args], server.url);
    assert.deepEqual(await call('channels'), [{ ...team, enabled: true, availability: offline }]);
    const record = await call('testSend', { channel: 'inbox', message: '测试' });
    assert.deepEqual(record.result, { status: 'unavailable', reason: offline.reason });
    assert.deepEqual(await call('list', team), [record]);
  } finally { await server.close(); }
});

test('停用或换目标同时阻止旧的待发消息，切回原目标也不会让旧消息复活', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'noyau-managed-reminder-'));
  const owner = openProduct({
    page, modules: [updates, createPushModule([inbox], { managed: true, reliable: true })],
    managementAccess: { push: manage },
  }, directory);
  t.after(async () => {
    await owner.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  async function call(path, input) {
    const response = await owner.handle(new Request('http://product/api/modules/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), 'local');
    assert.equal(response.status, 200);
    return (await response.json()).data;
  }
  const save = dedupKey => call('updates/save', { episode: 6, reminders: [{ ...reminder, dedupKey }] });
  await call('push/configure', team);
  await call('push/setEnabled', { channel: 'inbox', enabled: true });
  const [first] = await save('提醒一');
  assert.equal(first.result.status, 'pending');
  await call('push/setEnabled', { channel: 'inbox', enabled: false });
  await call('push/setEnabled', { channel: 'inbox', enabled: true });
  const [second] = await save('提醒二');
  await call('push/configure', { channel: 'inbox', target: '编辑组' });
  const [stale] = await save('提醒三');
  await call('push/configure', team);
  const records = await call('push/list', team);
  assert.deepEqual(new Set(records.map(row => row.id)), new Set([first.id, second.id, stale.id]));
  assert.ok(records.every(row => row.result.status === 'skipped' && row.attempts === 0));
});

test('本端检查期间被停用的渠道不再测试连接或发送', { timeout: 5000 }, async t => {
  const { open, call } = await fixture(t);
  const requests = [];
  for (const operation of ['testConnection', 'testSend', 'send']) {
    const checking = Promise.withResolvers();
    const ready = Promise.withResolvers();
    await open([{
      id: 'inbox',
      availability() { checking.resolve(); return ready.promise; },
      testConnection() { requests.push('检查连接'); return { available: true }; },
      send(input) { requests.push(input); return { status: 'accepted', receipt: '42' }; },
    }], { ...manage, [operation]: 'local' });
    await call('configure', team);
    await call('setEnabled', { channel: 'inbox', enabled: true });
    const data = { channel: 'inbox' };
    if (operation !== 'testConnection') data.message = '测试';
    if (operation === 'send') data.target = team.target;
    const result = call(operation, data);
    await checking.promise;
    try {
      await call('setEnabled', { channel: 'inbox', enabled: false });
    } finally { ready.resolve({ available: true }); }
    if (operation === 'testConnection') assert.equal((await result).available, false);
    else assert.equal((await result).result.status, 'unavailable');
  }
  assert.deepEqual(requests, []);
});
