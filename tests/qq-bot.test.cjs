const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { updates } = require('./fixtures/reliable-push-save.cjs');
const { openProduct } = require('../src/packages/core');
const { createCredentialsModule } = require('../src/packages/credentials');
const { createPushModule } = require('../src/packages/push');
const { createQQBotChannel } = require('../src/packages/push-qq-bot');

const channel = 'qq-bot';
const application = { appId: '10001', credentialRef: 'notice' };
const alternative = { appId: '20002', credentialRef: 'backup' };
const direct = { channel, credentialRef: 'notice', target: { appId: '10001', openid: 'Alice' } };
const group = { ...direct, target: { appId: '10001', group_openid: 'Team_A' } };

async function fixture(t, access = {}) {
  const requests = [];
  const auth = { accepted: true, value: 'test-secret' };
  const service = createServer(async (request, response) => {
    request.setEncoding('utf8');
    let text = '';
    for await (const chunk of request) text += chunk;
    const body = JSON.parse(text);
    requests.push([request.method, request.url, request.headers.authorization, body]);
    if (request.url === '/app/getAppAccessToken') {
      if (auth.temporary) {
        auth.temporary = false;
        return response.writeHead(503).end();
      }
      if (!auth.accepted) return response.writeHead(401).end(JSON.stringify({ message: 'test-secret' }));
      return response.end(JSON.stringify({ access_token: 'test-access-token', expires_in: '7200' }));
    }
    if (request.headers.authorization !== 'QQBot test-access-token') return response.writeHead(401).end();
    const warning = { code: 40001, message: 'test-secret test-access-token' };
    if (body.content === '拒绝') return response.writeHead(403).end(JSON.stringify(warning));
    if (body.content === '错误码') return response.end(JSON.stringify(warning));
    if (body.content === '断线') return request.socket.destroy();
    if (body.content === '异常编号') return response.end(JSON.stringify({ id: 'test-access-token' }));
    if (body.content === '无回执') return response.end('{}');
    response.end(JSON.stringify({ id: 'msg-' + body.content }));
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => service.close(resolve)));
  const baseUrl = 'http://127.0.0.1:' + service.address().port;
  const directory = await mkdtemp(join(tmpdir(), 'noyau-qq-'));
  let owner, bot;
  t.after(async () => {
    await owner?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  async function open(applications = [application, alternative]) {
    await owner?.close();
    const credentials = createCredentialsModule({ external: () => auth.value });
    bot = createQQBotChannel({ applications, baseUrl });
    owner = openProduct({
      page: join(__dirname, '../src/examples/notes/dist/ui/vue'),
      modules: [updates, credentials, createPushModule([bot], { managed: true, reliable: true, credentials })],
      managementAccess: { push: {
        configure: 'local', channels: 'local', setEnabled: 'local', testConnection: 'local', testSend: 'local', ...access,
      } },
    }, directory);
    owner.startBackground();
  }
  async function call(operation, input = null, status = 200, entry = 'local') {
    const path = operation.includes('/') ? operation : 'push/' + operation;
    const response = await owner.handle(new Request('http://product/api/modules/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), entry);
    const text = await response.text();
    assert.doesNotMatch(text, /test-secret|test-access-token/);
    assert.equal(response.status, status, operation + ' ' + text);
    if (response.ok) return JSON.parse(text).data;
  }
  await open();
  return { call, open, requests, auth, get bot() { return bot; } };
}

test('本机可手填应用和目标，只能保存授权的应用与凭据引用组合，换端后重新核对', async t => {
  const { call, open } = await fixture(t);
  await call('configure', direct, 403, 'guest');
  await call('testSend', { channel, message: '未授权' }, 403, 'guest');
  assert.deepEqual(await call('configure', direct), { ...direct, enabled: false });
  await call('setEnabled', { channel, enabled: true });
  await call('configure', { ...direct, credentialRef: 'backup' }, 400);
  for (const target of [
    { appId: '30003', openid: 'Alice' }, { ...direct.target, group_openid: 'Team_A' },
    { ...direct.target, clientSecret: 'hidden' }, { ...direct.target, openid: '../bad' }, { openid: 'Alice' },
  ]) await call('configure', { ...direct, target }, 400);
  assert.deepEqual(await call('channels'), [{ ...direct, enabled: true, availability: { available: true } }]);
  assert.deepEqual(await call('configure', group), { ...group, enabled: true });
  await open([{ appId: '30003', credentialRef: 'notice' }]);
  const [saved] = await call('channels');
  assert.equal(saved.availability.available, false);
  assert.match(saved.availability.reason, /应用/);
});

test('连接测试仅通过本机服务鉴权，失败给出原因且不返回凭据和访问令牌', async t => {
  const { call, requests, auth } = await fixture(t);
  await call('configure', direct);
  await call('setEnabled', { channel, enabled: true });
  await call('testConnection', { channel }, 403, 'guest');
  assert.deepEqual(await call('testConnection', { channel }), { available: true });
  assert.deepEqual(requests, [['POST', '/app/getAppAccessToken', undefined, { appId: '10001', clientSecret: 'test-secret' }]]);
  auth.accepted = false;
  const result = await call('testConnection', { channel });
  assert.equal(result.available, false);
  assert.match(result.reason, /鉴权.*401/);
  assert.deepEqual(await call('list'), []);
});

test('私聊与群聊使用各自的开放标识发送纯文本，按原目标分别核对回执', async t => {
  const { call, requests } = await fixture(t);
  await call('configure', direct);
  await call('setEnabled', { channel, enabled: true });
  await call('testSend', { channel, target: group.target, message: '替换目标' }, 400);
  const first = await call('testSend', { channel, message: '私聊' });
  assert.deepEqual(first.result, { status: 'accepted', receipt: 'msg-私聊' });
  await call('configure', group);
  const second = await call('testSend', { channel, message: '群聊' });
  assert.deepEqual(second.result, { status: 'accepted', receipt: 'msg-群聊' });
  assert.deepEqual(requests.filter(([, path]) => path.startsWith('/v2/')), [
    ['POST', '/v2/users/Alice/messages', 'QQBot test-access-token', { msg_type: 0, content: '私聊' }],
    ['POST', '/v2/groups/Team_A/messages', 'QQBot test-access-token', { msg_type: 0, content: '群聊' }],
  ]);
  assert.deepEqual(await call('list', { channel, target: direct.target }), [first]);
  assert.deepEqual(await call('list', { channel, target: group.target }), [second]);
});

test('明确拒绝和发送结果待确认分别记录原因，服务回显的密钥或令牌不进入记录', async t => {
  const { call, auth } = await fixture(t);
  await call('configure', group);
  await call('setEnabled', { channel, enabled: true });
  const history = [];
  for (const [message, outcome, reason] of [
    ['拒绝', 'failed', /403/], ['错误码', 'failed', /40001/],
    ['断线', 'unconfirmed', /回执/], ['无回执', 'unconfirmed', /编号/], ['异常编号', 'unconfirmed', /编号/],
    ['鉴权失败', 'failed', /鉴权/],
  ]) {
    if (message === '鉴权失败') auth.accepted = false;
    const record = await call('testSend', { channel, message });
    assert.equal(record.result.status, outcome);
    assert.match(record.result.reason, reason);
    history.push(record);
  }
  assert.deepEqual(new Set(await call('list', { channel, target: group.target })), new Set(history));
});

test('缺凭据保留待发，换目标跳过旧消息，鉴权服务恢复后续发，接管不重发丢回执的提醒', async t => {
  const { auth, requests, open, call } = await fixture(t);
  async function save({ target }, message) {
    const reminders = [{ channel, target, message, dedupKey: message }];
    const [record] = await call('updates/save', { episode: 6, reminders });
    return record.id;
  }
  async function waitFor(id, status, reason) {
    const deadline = AbortSignal.timeout(5000);
    while (true) {
      const record = (await call('list')).find(row => row.id === id);
      if (record.result.status === status && (!reason || reason.test(record.result.reason))) return record;
      if (deadline.aborted) assert.fail(JSON.stringify(record));
      await delay(20);
    }
  }

  auth.value = undefined;
  await call('configure', direct);
  await call('setEnabled', { channel, enabled: true });
  const old = await save(direct, '给私聊');
  assert.equal((await waitFor(old, 'pending', /重新授权/)).attempts, 0);
  await call('configure', group);
  assert.equal((await waitFor(old, 'skipped', /变更/)).attempts, 0);
  const current = await save(group, '新群');
  await waitFor(current, 'pending', /重新授权/);
  assert.deepEqual(requests, []);
  auth.temporary = true;
  auth.value = 'test-secret';
  await open();
  const delivered = await waitFor(current, 'accepted');
  assert.equal(delivered.attempts, 2);
  const lost = await save(group, '断线');
  await waitFor(lost, 'unconfirmed', /QQ 机器人回执/);
  await open();
  await call('configure', direct);
  await waitFor(await save(direct, '私聊'), 'accepted');
  assert.equal((await waitFor(lost, 'unconfirmed')).attempts, 1);
  assert.deepEqual(requests.filter(([, path]) => path.startsWith('/v2/')).map(([, path, , body]) => [path, body.content]), [
    ['/v2/groups/Team_A/messages', '新群'], ['/v2/groups/Team_A/messages', '断线'], ['/v2/users/Alice/messages', '私聊'],
  ]);
});

test('桌面页面手填私聊并独立启停两条渠道，Server 接管后 OneBot 可用，官方机器人重新启用后可发群聊',
  { timeout: 40000 }, async t => {
    const { runHostFixture, electron } = require('./fixtures/run-host.cjs');
    const { serve } = require('../src/packages/server');
    const { request } = require('./fixtures/task-host.cjs');
    const { createQQProduct, simulateQQ } = require('../src/examples/qq-bot/product.cjs');
    const received = [];
    const service = await simulateQQ((target, message) => received.push([target, message]));
    const directory = await mkdtemp(join(tmpdir(), 'noyau-qq-page-'));
    let server;
    t.after(async () => {
      await server?.close();
      await service.close();
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    });
    const desktop = await runHostFixture(electron, 'qq-desktop.cjs', [directory, service.url]);
    assert.match(desktop.probe, /连接正常/);
    assert.match(desktop.sent, /已接受/);
    assert.match(desktop.history, /Alice.*已接受/);
    assert.doesNotMatch(JSON.stringify(desktop), /demo-secret|demo-token/);
    server = await serve(createQQProduct(service.url), directory, 0);
    const call = (operation, input) => request(['push', operation, input], server.url);
    const one = { channel: 'qq-onebot' };
    const [official, onebot] = await call('channels');
    assert.deepEqual(official.target, direct.target);
    assert.equal(official.enabled, false);
    assert.equal(onebot.enabled, true);
    assert.equal((await call('testConnection', { channel })).available, false);
    assert.equal((await call('testConnection', one)).available, true);
    assert.equal((await call('testSend', { ...one, message: '接管后' })).result.status, 'accepted');
    await call('setEnabled', { ...one, enabled: false });
    await call('configure', group);
    await call('setEnabled', { channel, enabled: true });
    assert.equal((await call('testSend', { channel, message: '群通知' })).result.status, 'accepted');
    assert.equal((await call('testConnection', one)).available, false);
    assert.equal((await call('list', { channel, target: direct.target })).length, 1);
    assert.deepEqual(received, [['Alice', '桌面私聊'], ['123456', '接管后'], ['Team_A', '群通知']]);
  });

test('产品入口拒绝无效应用、重复凭据引用、非本机明文地址和无效超时', () => {
  const applications = [application];
  assert.throws(() => createQQBotChannel({ applications, baseUrl: 'http://qq.example.org' }), /HTTPS/);
  assert.throws(() => createQQBotChannel({ applications, timeoutMs: 0 }), RangeError);
  assert.throws(() => createQQBotChannel({ applications: [application, application] }), /凭据引用/);
  assert.throws(() => createQQBotChannel({ applications: [{ ...application, appId: 10001 }] }), /应用标识/);
});

const startBinding = kind => ({ channel, binding: { action: 'start', ...application, kind } });
const bindingStep = (action, code) => ({ channel, binding: { action, code } });

function privateMessage(content, user = 'Alice') {
  return {
    op: 0, t: 'C2C_MESSAGE_CREATE',
    d: { content, author: { user_openid: user }, timestamp: new Date().toISOString() },
  };
}

test('私聊绑定先核对会话，确认后才能发测试消息并按目标查记录', async t => {
  const { bot, call, requests } = await fixture(t);
  const { code } = await call('configure', startBinding('private'));
  assert.ok(code);
  const check = bindingStep('check', code);
  const confirm = bindingStep('confirm', code);
  assert.equal((await call('configure', check)).target, undefined);
  await call('configure', confirm, 400);
  assert.equal(bot.receiveVerifiedEvent('10001', privateMessage(code)), true);
  assert.deepEqual((await call('configure', check)).target, direct.target);
  assert.equal((await call('channels'))[0].target, undefined);
  assert.deepEqual(await call('configure', confirm), { ...direct, enabled: false });
  assert.deepEqual(requests, []);
  await call('setEnabled', { channel, enabled: true });
  const sent = await call('testSend', { channel, message: '绑定成功' });
  assert.equal(sent.result.status, 'accepted');
  assert.deepEqual(await call('list', { channel, target: direct.target }), [sent]);
  assert.deepEqual(requests.at(-1), ['POST', '/v2/users/Alice/messages', 'QQBot test-access-token', { msg_type: 0, content: '绑定成功' }]);
});

function groupMessage(content, group = 'Team_A') {
  return {
    op: 0, t: 'GROUP_AT_MESSAGE_CREATE',
    d: { content, group_openid: group, author: { member_openid: 'Bob' }, timestamp: new Date().toISOString() },
  };
}

test('改绑群聊时忽略错误的绑定码、应用和会话，确认群目标才跳过原目标的待发消息', async t => {
  const { bot, call, requests, auth } = await fixture(t);
  await call('configure', direct);
  await call('setEnabled', { channel, enabled: true });
  auth.value = undefined;
  const old = { channel, target: direct.target };
  await call('updates/save', { episode: 1, reminders: [{ ...old, dedupKey: '1', message: '原提醒' }] });
  const { code } = await call('configure', startBinding('group'));
  const confirm = bindingStep('confirm', code);
  assert.equal(bot.receiveVerifiedEvent('10001', groupMessage(code + '0')), false);
  assert.equal(bot.receiveVerifiedEvent('20002', groupMessage(code)), false);
  assert.equal(bot.receiveVerifiedEvent('10001', privateMessage(code)), false);
  assert.equal(bot.receiveVerifiedEvent('10001', groupMessage(code, 'bad/name')), false);
  await call('configure', confirm, 400);
  assert.deepEqual((await call('channels'))[0].target, direct.target);
  assert.equal(bot.receiveVerifiedEvent('10001', groupMessage(' ' + code)), true);
  assert.deepEqual((await call('configure', bindingStep('check', code))).target, group.target);
  assert.equal((await call('list', old))[0].result.status, 'pending');
  assert.deepEqual(await call('configure', confirm), { ...group, enabled: true });
  assert.equal((await call('list', old))[0].result.status, 'skipped');
  auth.value = 'test-secret';
  const sent = await call('testSend', { channel, message: '群测试' });
  assert.equal(sent.result.status, 'accepted');
  assert.deepEqual(await call('list', { channel, target: group.target }), [sent]);
  assert.deepEqual(requests.filter(([, path]) => path.startsWith('/v2/')), [
    ['POST', '/v2/groups/Team_A/messages', 'QQBot test-access-token', { msg_type: 0, content: '群测试' }],
  ]);
});

test('绑定码五分钟有效，首个匹配目标不受重放、过期消息或其他会话影响', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-30T02:00:00Z') });
  const { bot, call } = await fixture(t);
  await call('configure', group);
  const begin = () => call('configure', startBinding('private'));
  const first = await begin();
  assert.equal(first.expiresAt, Date.now() + 300_000);
  const next = await begin();
  assert.equal(bot.receiveVerifiedEvent('10001', privateMessage(first.code)), false);
  for (const timestamp of ['昨天', '2026-11-30T01:59:59Z', '2026-11-30T02:10:00Z']) {
    const stale = privateMessage(next.code);
    stale.d.timestamp = timestamp;
    assert.equal(bot.receiveVerifiedEvent('10001', stale), false);
  }
  const matched = privateMessage(next.code);
  assert.equal(bot.receiveVerifiedEvent('10001', matched), true);
  assert.equal(bot.receiveVerifiedEvent('10001', privateMessage(next.code, 'Another')), false);
  assert.equal(bot.receiveVerifiedEvent('10001', matched), false);
  assert.deepEqual((await call('configure', bindingStep('check', next.code))).target, direct.target);
  t.mock.timers.tick(300_000);
  await call('configure', bindingStep('check', next.code), 400);
  await call('configure', bindingStep('confirm', next.code), 400);
  const late = await begin();
  t.mock.timers.tick(300_000);
  assert.equal(bot.receiveVerifiedEvent('10001', privateMessage(late.code)), false);
  assert.deepEqual((await call('channels'))[0].target, group.target);
  const current = await begin();
  const message = privateMessage(current.code);
  assert.equal(bot.receiveVerifiedEvent('10001', message), true);
  const confirm = bindingStep('confirm', current.code);
  await call('configure', confirm);
  await call('configure', group);
  assert.equal(bot.receiveVerifiedEvent('10001', message), false);
  await call('configure', confirm, 400);
  assert.deepEqual((await call('channels'))[0].target, group.target);
});

test('管理目标的权限覆盖绑定全程，页面不能提交模拟回调，测试发送需要另行授权', async t => {
  const { call, bot, requests } = await fixture(t, { testSend: 'background' });
  const start = startBinding('private');
  await call('configure', start, 403, 'guest');
  await call('configure', { ...start, target: direct.target }, 400);
  await call('configure', { channel, binding: { ...start.binding, credentialRef: 'backup' } }, 400);
  await call('configure', startBinding('unknown'), 400);
  const { code } = await call('configure', start);
  const check = bindingStep('check', code);
  const confirm = bindingStep('confirm', code);
  await call('configure', check, 403, 'guest');
  const message = privateMessage(code);
  await call('configure', { channel, binding: { ...check.binding, event: message } }, 400);
  await call('configure', { ...confirm, credentialRef: 'notice' }, 400);
  await call('configure', { channel, binding: { ...confirm.binding, target: group.target } }, 400);
  assert.equal((await call('configure', check)).target, undefined);
  assert.equal(bot.receiveVerifiedEvent('10001', message), true);
  await call('configure', confirm, 403, 'guest');
  await call('configure', bindingStep('confirm', code + '0'), 400);
  await call('configure', { channel, binding: { ...confirm.binding, target: group.target } }, 400);
  assert.equal((await call('channels'))[0].target, undefined);
  await call('configure', confirm);
  await call('setEnabled', { channel, enabled: true });
  await call('testSend', { channel, message: '未授权' }, 403);
  assert.deepEqual(await call('list'), []);
  assert.deepEqual(requests, []);
});

test('桌面页面显示私聊绑定码并确认目标，Server 接管后能改绑群聊并查询原目标回执',
  { timeout: 40000 }, async t => {
    const { runHostFixture, electron } = require('./fixtures/run-host.cjs');
    const { serve } = require('../src/packages/server');
    const { request } = require('./fixtures/task-host.cjs');
    const { createQQProduct, simulateQQ } = require('../src/examples/qq-bot/product.cjs');
    const received = [];
    const service = await simulateQQ((target, message) => received.push([target, message]));
    const directory = await mkdtemp(join(tmpdir(), 'noyau-qq-bind-'));
    let server;
    t.after(async () => {
      await server?.close();
      await service.close();
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    });
    const desktop = await runHostFixture(electron, 'qq-binding.cjs', [directory, service.url]);
    assert.ok(desktop.candidate.code);
    assert.match(desktop.candidate.state, /尚未配置/);
    assert.match(desktop.candidate.result, /私聊 Alice/);
    assert.match(desktop.saved.state, /私聊 Alice/);
    assert.equal(desktop.saved.code, '');
    assert.match(desktop.sent.result, /已接受/);
    const product = createQQProduct(service.url);
    server = await serve(product, directory, 0);
    const call = (operation, input) => request(['push', operation, input], server.url);
    const { code } = await call('configure', startBinding('group'));
    assert.equal(product.simulateChat('群聊 ' + code), true);
    assert.deepEqual((await call('configure', bindingStep('check', code))).target, group.target);
    await call('configure', bindingStep('confirm', code));
    const sent = await call('testSend', { channel, message: '换端群聊' });
    assert.equal(sent.result.status, 'accepted');
    assert.deepEqual(await call('list', { channel, target: group.target }), [sent]);
    assert.equal((await call('list', { channel, target: direct.target }))[0].result.status, 'accepted');
    assert.deepEqual(received, [['Alice', '测试提醒'], ['Team_A', '换端群聊']]);
  });
