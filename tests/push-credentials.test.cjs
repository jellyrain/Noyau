const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { openProduct } = require('../src/packages/core');
const { createCredentialsModule } = require('../src/packages/credentials');
const { createPushModule } = require('../src/packages/push');
const { createTasksModule } = require('../src/packages/tasks');
const { createOneBotChannel } = require('../src/packages/push-qq-onebot');
const { updates } = require('./fixtures/reliable-push-save.cjs');
const { waitForSettledTasks } = require('./fixtures/task-host.cjs');

const group = { channel: 'bot', target: '群 A', credentialRef: 'bot-key' };
const inbox = { channel: 'inbox', target: '收件箱' };
const access = {
  credentials: { set: 'local', remove: 'local' },
  push: {
    configure: 'local', setEnabled: 'local', testConnection: 'local', testSend: 'guest',
    channels: 'local', send: 'local', detail: 'local', retry: 'local',
  },
};

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-push-credential-'));
  const key = randomBytes(32);
  const local = { directory: join(root, 'vault'), key: () => key };
  const received = [];
  const mailbox = {
    id: 'inbox',
    availability: () => ({ available: true }),
    send(input) {
      received.push(input);
      return { status: 'accepted', receipt: 'ok' };
    },
  };
  const bot = {
    ...mailbox, id: 'bot', credentialRefs: ['bot-key'],
    testConnection(signal, credential) { return { available: credential.value === 'private-token' }; },
    send(input, signal, id, credential) {
      if (credential.value !== 'private-token') return { status: 'failed', reason: '未授权' };
      return mailbox.send(input);
    },
  };
  let owner;
  t.after(async () => {
    await owner?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  async function open({ source = { local }, channel = bot, extra = [] } = {}) {
    await owner?.close();
    const credentials = createCredentialsModule(source);
    const push = createPushModule([channel, mailbox], { managed: true, reliable: true, credentials });
    owner = openProduct({
      page: join(__dirname, '../src/examples/notes/dist/ui/vue'),
      modules: [updates, credentials, push, ...extra], managementAccess: access,
    }, join(root, 'data'));
    return owner;
  }
  function post(path, input = null, entry = 'local') {
    return owner.handle(new Request('http://product/api/modules/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), entry);
  }
  async function call(path, input, entry) {
    const response = await post(path, input, entry);
    assert.equal(response.status, 200, path);
    return (await response.json()).data;
  }
  async function enable(settings) {
    const config = await call('push/configure', settings);
    await call('push/setEnabled', { channel: settings.channel, enabled: true });
    return config;
  }
  async function waitFor(id, status, reason) {
    const timeout = AbortSignal.timeout(5000);
    while (true) {
      const row = (await call('push/list')).find(item => item.id === id);
      if (row?.result.status === status && (!reason || reason.test(row.result.reason))) return row;
      if (timeout.aborted) assert.fail('未等到 ' + status + '，当前记录 ' + JSON.stringify(row));
      await delay(15);
    }
  }
  return { open, call, post, enable, received, bot, waitFor };
}

test('仅允许为渠道配置产品声明的凭据引用，管理操作逐项授权，接管后按当前端重新核对引用', async t => {
  const { open, call, post, enable, bot } = await fixture(t);
  await open();
  assert.equal((await post('push/configure', group, 'guest')).status, 403);
  assert.deepEqual(await enable(group), { ...group, enabled: false });
  for (const config of [
    { ...group, credentialRef: 'other-key' }, { ...group, credentialRef: undefined },
    { ...inbox, credentialRef: group.credentialRef }, { ...group, value: 'private-token' },
  ]) assert.equal((await post('push/configure', config)).status, 400);
  const probe = { channel: 'bot' };
  assert.equal((await post('push/testConnection', probe, 'guest')).status, 403);
  assert.equal((await post('push/testSend', { ...probe, credentialRef: 'other-key', message: '越权' }, 'guest')).status, 400);
  assert.equal((await post('push/send', { ...group, credentialRef: 'other-key', message: '越权' })).status, 400);
  const [missing] = await call('push/channels');
  assert.equal(missing.availability.available, false);
  assert.match(missing.availability.reason, /重新授权/);
  await call('credentials/set', { ref: 'bot-key', value: 'private-token' });
  assert.deepEqual(await call('push/testConnection', probe), { available: true });
  await open({ channel: { ...bot, credentialRefs: ['other-key'] } });
  const [moved] = await call('push/channels');
  assert.equal(moved.credentialRef, 'bot-key');
  assert.equal(moved.availability.available, false);
  assert.match(moved.availability.reason, /凭据引用/);
  const refused = await call('push/testSend', { ...probe, message: '测试' }, 'guest');
  assert.equal(refused.result.status, 'unavailable');
});

function reminder({ channel, target }, message) {
  return { channel, target, message, dedupKey: message };
}

test('缺少凭据时手动重试保留原失败，重新授权只自动续发原本的待发消息', async t => {
  const { open, call, enable, waitFor, bot, received } = await fixture(t);
  const channel = {
    ...bot,
    send(input, signal, id, credential) {
      if (!received.length) {
        received.push(input);
        return { status: 'failed', reason: '未受理' };
      }
      return bot.send(input, signal, id, credential);
    },
  };
  (await open({ channel })).startBackground();
  await enable(group);
  const authorize = () => call('credentials/set', { ref: 'bot-key', value: 'private-token' });
  await authorize();
  const [failed] = await call('updates/save', { episode: 6, reminders: [reminder(group, '旧提醒')] });
  const original = await waitFor(failed.id, 'failed');
  await call('credentials/remove', { ref: 'bot-key' });
  const request = { id: failed.id, attempts: 1 };
  const reply = await call('push/retry', request);
  assert.equal(reply.retried, false);
  assert.match(reply.reason, /重新授权/);
  const [pending] = await call('updates/save', { episode: 7, reminders: [reminder(group, '正常提醒')] });
  await waitFor(pending.id, 'pending', /重新授权/);
  await authorize();
  await waitFor(pending.id, 'accepted');
  assert.deepEqual((await call('push/detail', { id: failed.id })).record, original);
  assert.deepEqual(received.map(item => item.message), ['旧提醒', '正常提醒']);
  const retry = await call('push/retry', request);
  assert.equal(retry.retried, true);
  assert.deepEqual(retry.record.result, { status: 'accepted', receipt: 'ok' });
  assert.deepEqual(received.map(item => item.message), ['旧提醒', '正常提醒', '旧提醒']);
});

test('受管理渠道停用再启用或换群再切回，接管后也只能重试变更后的失败消息', async t => {
  const { open, call, enable, waitFor, bot, received } = await fixture(t);
  const channel = {
    ...bot, send(input) { received.push(input); return { status: 'failed', reason: '已拒绝' }; },
  };
  (await open({ channel })).startBackground();
  await enable(group);
  await call('credentials/set', { ref: 'bot-key', value: 'private-token' });
  async function fail(message) {
    const [{ id }] = await call('updates/save', { episode: 6, reminders: [reminder(group, message)] });
    await waitFor(id, 'failed');
    return { id, attempts: 1 };
  }
  const disabled = await fail('停用前');
  await call('push/setEnabled', { channel: 'bot', enabled: false });
  await call('push/setEnabled', { channel: 'bot', enabled: true });
  const changed = await fail('换群前');
  await call('push/configure', { ...group, target: '群 B' });
  await call('push/configure', group);
  const fresh = await fail('切回后');
  (await open({ channel })).startBackground();
  for (const request of [disabled, changed]) {
    assert.equal((await call('push/retry', request)).retried, false);
    const { record, attempts } = await call('push/detail', { id: request.id });
    assert.equal(record.result.status, 'failed');
    assert.equal(attempts.length, 1);
  }
  assert.equal((await call('push/retry', fresh)).retried, true);
  assert.deepEqual(received.map(({ target, message }) => [target, message]), [
    ['群 A', '停用前'], ['群 A', '换群前'], ['群 A', '切回后'], ['群 A', '切回后'],
  ]);
});

for (const source of ['本机托管', '外部来源']) {
  test(source + '凭据缺失时保留待发，其他渠道和任务继续，重新授权后续发原目标', { timeout: 15000 }, async t => {
    const { open, call, enable, received, waitFor } = await fixture(t);
    await open();
    await enable(group);
    await enable(inbox);
    const [pending, other] = await call('updates/save', {
      episode: 6, reminders: [reminder(group, '更新'), reminder(inbox, '收件')],
    });
    const ready = Promise.withResolvers();
    const tasks = createTasksModule([{
      name: '整理资料',
      trigger(submit) { ready.resolve(submit); },
      async run({ call }) { await call('updates', 'read'); },
    }]);
    let token;
    const current = await open({
      source: source === '外部来源' ? { external: ref => ref === 'bot-key' ? token : undefined } : undefined,
      extra: [tasks],
    });
    current.startBackground();
    const missing = await waitFor(pending.id, 'pending', /重新授权/);
    assert.equal(missing.attempts, 0);
    assert.deepEqual(await call('push/detail', { id: pending.id }), { record: missing, attempts: [] });
    const task = await (await ready.promise)();
    const history = await waitForSettledTasks(name => call(name + '/list'), AbortSignal.timeout(5000));
    assert.deepEqual(history.map(row => [row.id, row.status]), [[task, 'completed']]);
    await waitFor(other.id, 'accepted');
    assert.deepEqual(received, [{ target: '收件箱', message: '收件' }]);
    if (source === '外部来源') token = 'private-token';
    else await call('credentials/set', { ref: 'bot-key', value: 'private-token' });
    assert.deepEqual(await waitFor(pending.id, 'accepted'), {
      ...pending, attempts: 1, result: { status: 'accepted', receipt: 'ok' },
    });
    assert.deepEqual(received, [{ target: '收件箱', message: '收件' }, { target: '群 A', message: '更新' }]);
    const detail = await call('push/detail', { id: pending.id });
    assert.deepEqual(detail.attempts.map(item => item.result), [{ status: 'accepted', receipt: 'ok' }]);
    assert.doesNotMatch(JSON.stringify(await call('push/list')), /private-token/);
  });
}

test('渠道检查、连接、即时发送与可靠推送的公开错误和回执都不包含凭据', async t => {
  const { open, call, enable, waitFor, bot } = await fixture(t);
  let offline = true;
  const owner = await open({ channel: {
    ...bot,
    availability(signal, credential) {
      if (offline) throw new Error('连接失败：' + credential.value);
      return { available: true };
    },
    testConnection(signal, credential) { return { available: false, reason: '拒绝 ' + credential.value }; },
    send({ message }, signal, id, credential) {
      if (message === '拒绝') return { status: 'failed', reason: '拒绝 ' + credential.value };
      if (message === '接受') return { status: 'accepted', receipt: '编号 ' + credential.value };
      if (message === '正常') return { status: 'accepted', receipt: 'ok' };
      throw new Error('连接中断 ' + credential.value);
    },
  } });
  await enable(group);
  await call('credentials/set', { ref: 'bot-key', value: 'private-token' });
  const offlineStatus = await call('push/channels');
  assert.equal(offlineStatus[0].availability.available, false);
  assert.doesNotMatch(JSON.stringify(offlineStatus), /private-token/);
  offline = false;
  const connection = await call('push/testConnection', { channel: 'bot' });
  assert.equal(connection.available, false);
  assert.doesNotMatch(JSON.stringify(connection), /private-token/);
  const sample = await call('push/testSend', { channel: 'bot', message: '拒绝' }, 'guest');
  assert.equal(sample.result.status, 'failed');
  const receipt = await call('push/send', { channel: 'bot', target: '群 A', message: '接受' });
  assert.equal(receipt.result.status, 'accepted');
  const ok = await call('push/testSend', { channel: 'bot', message: '正常' }, 'guest');
  assert.deepEqual(ok.result, { status: 'accepted', receipt: 'ok' });
  const [lost, rejected, accepted] = await call('updates/save', {
    episode: 6, reminders: ['断线', '拒绝', '接受'].map(text => reminder(group, text)),
  });
  owner.startBackground();
  const unknown = await waitFor(lost.id, 'unconfirmed', /未取得渠道回执/);
  const failure = await waitFor(rejected.id, 'failed', /已隐藏/);
  const success = await waitFor(accepted.id, 'accepted');
  await owner.close();
  await open();
  await call('push/configure', { ...group, target: '群 B' });
  const history = await call('push/list');
  assert.deepEqual(new Set(history), new Set([sample, receipt, ok, unknown, failure, success]));
  assert.doesNotMatch(JSON.stringify(history), /private-token/);
  for (const record of [unknown, failure, success]) {
    const detail = await call('push/detail', { id: record.id });
    assert.equal(detail.record.target, '群 A');
    assert.deepEqual(detail.attempts.map(item => item.result), [record.result]);
    assert.doesNotMatch(JSON.stringify(detail), /private-token/);
  }
});

test('OneBot 缺凭据时停用、换群只跳过尚未发出的旧消息，接管后不会重发已接受和待确认的消息', async t => {
  const received = [];
  const service = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer private-token') return res.writeHead(401).end();
    if (req.url === '/get_status') return res.end(JSON.stringify({ status: 'ok', retcode: 0, data: { good: true } }));
    let text = '';
    for await (const chunk of req) text += chunk;
    const { message, group_id } = JSON.parse(text);
    received.push([group_id, message]);
    if (message === '断线') return req.socket.destroy();
    res.end(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: received.length } }));
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => service.close(resolve)));
  const { open, call, enable, waitFor } = await fixture(t);
  const baseUrl = 'http://127.0.0.1:' + service.address().port;
  const channel = createOneBotChannel({ baseUrl, credentialRefs: ['bot-key'] });
  const groupA = { ...group, channel: 'qq-onebot', target: { group_id: 100 } };
  const groupB = { ...groupA, target: { group_id: 200 } };
  async function save(config, message) {
    const [record] = await call('updates/save', { episode: 6, reminders: [reminder(config, message)] });
    return record.id;
  }
  (await open({ channel })).startBackground();
  await enable(groupA);
  const disabled = await save(groupA, '停用前');
  await waitFor(disabled, 'pending', /重新授权/);
  await call('push/setEnabled', { channel: 'qq-onebot', enabled: false });
  await call('push/setEnabled', { channel: 'qq-onebot', enabled: true });
  const changed = await save(groupA, '换群前');
  await waitFor(changed, 'pending', /重新授权/);
  await call('push/configure', groupB);
  await call('credentials/set', { ref: 'bot-key', value: 'private-token' });
  assert.deepEqual(await call('push/testConnection', { channel: 'qq-onebot' }), { available: true });
  const accepted = await save(groupB, '新群');
  await waitFor(accepted, 'accepted');
  const lost = await save(groupB, '断线');
  await waitFor(lost, 'unconfirmed', /OneBot/);
  const next = await open({ channel });
  await call('push/configure', groupA);
  next.startBackground();
  const fresh = await save(groupA, '切回后');
  await waitFor(fresh, 'accepted');
  const records = await call('push/list', { target: groupA.target });
  for (const [id, reason] of [[disabled, /停用/], [changed, /变更/]]) {
    const old = records.find(record => record.id === id);
    assert.equal(old.result.status, 'skipped');
    assert.match(old.result.reason, reason);
    assert.equal(old.attempts, 0);
  }
  assert.deepEqual(received, [[200, '新群'], [200, '断线'], [100, '切回后']]);
});

test('外部凭据来源迟迟未返回时，另一渠道后来登记的待发消息仍能送达', { timeout: 15000 }, async t => {
  const { open, call, enable, waitFor, received } = await fixture(t);
  const lookup = Promise.withResolvers();
  const response = Promise.withResolvers();
  const owner = await open({ source: {
    external() {
      lookup.resolve();
      return response.promise;
    },
  } });
  await enable(group);
  await enable(inbox);
  owner.startBackground();
  try {
    const [pending] = await call('updates/save', { episode: 6, reminders: [reminder(group, '等待授权')] });
    await lookup.promise;
    const [other] = await call('updates/save', { episode: 7, reminders: [reminder(inbox, '正常提醒')] });
    await waitFor(other.id, 'accepted');
    assert.deepEqual(received, [{ target: '收件箱', message: '正常提醒' }]);
    await call('push/configure', { ...group, target: '群 B' });
    await waitFor(pending.id, 'skipped');
  } finally {
    response.resolve('private-token');
  }
  await owner.close();
  assert.deepEqual(received, [{ target: '收件箱', message: '正常提醒' }]);
});

test('等待回执时换群又切回，接管后保留发送结果待确认，不再自动尝试', { timeout: 15000 }, async t => {
  const { open, enable, call, waitFor, bot, received } = await fixture(t);
  const sending = Promise.withResolvers();
  const reply = Promise.withResolvers();
  const channel = {
    ...bot, deduplicates: true,
    send(input) {
      received.push(input);
      if (input.message === '新提醒') return { status: 'accepted', receipt: '42' };
      sending.resolve();
      return reply.promise;
    },
  };
  const owner = await open({ channel });
  await enable(group);
  await call('credentials/set', { ref: 'bot-key', value: 'private-token' });
  const [old] = await call('updates/save', { episode: 6, reminders: [reminder(group, '旧提醒')] });
  owner.startBackground();
  await sending.promise;
  try {
    await call('push/configure', { ...group, target: '群 B' });
    await call('push/configure', group);
  } finally {
    reply.resolve({ status: 'unconfirmed', reason: '回执丢失' });
  }
  await waitFor(old.id, 'unconfirmed', /回执丢失/);
  const next = await open({ channel });
  const [fresh] = await call('updates/save', { episode: 7, reminders: [reminder(group, '新提醒')] });
  next.startBackground();
  await waitFor(fresh.id, 'accepted');
  await next.close();
  assert.deepEqual(received.map(item => item.message), ['旧提醒', '新提醒']);
});

test('不支持去重的渠道在等待回执时切回原群，迟到的明确拒绝不能让旧消息重发', { timeout: 10000 }, async t => {
  const { open, enable, call, waitFor, bot, received } = await fixture(t);
  const sending = Promise.withResolvers();
  const reply = Promise.withResolvers();
  let declined = false;
  const channel = {
    ...bot,
    send(input) {
      if (!declined) {
        sending.resolve();
        declined = true;
        return reply.promise;
      }
      received.push(input);
      return { status: 'accepted', receipt: '42' };
    },
  };
  const owner = await open({ channel });
  await enable(group);
  await call('credentials/set', { ref: 'bot-key', value: 'private-token' });
  const [old] = await call('updates/save', { episode: 6, reminders: [reminder(group, '旧提醒')] });
  owner.startBackground();
  await sending.promise;
  try {
    await call('push/configure', { ...group, target: '群 B' });
    await call('push/configure', group);
  } finally {
    reply.resolve({ status: 'failed', retryable: true, reason: '暂不可用，未受理' });
  }
  const next = await open({ channel });
  const [record] = await call('push/list');
  assert.equal(record.id, old.id);
  assert.equal(record.result.status, 'skipped');
  assert.equal(record.attempts, 1);
  assert.match(record.result.reason, /变更/);
  const [fresh] = await call('updates/save', { episode: 7, reminders: [reminder(group, '新提醒')] });
  next.startBackground();
  await waitFor(fresh.id, 'accepted');
  await next.close();
  assert.deepEqual(received, [{ target: '群 A', message: '新提醒' }]);
});
