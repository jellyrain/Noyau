const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { cp, mkdtemp, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct } = require('../src/packages/core');
const { serve } = require('../src/packages/server');
const { createTasksModule } = require('../src/packages/tasks');
const { waitForSettledTasks } = require('./fixtures/task-host.cjs');
const { credentialProduct } = require('./fixtures/credentials-product.cjs');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-credentials-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const inbox = [];
  const receiver = createServer((request, response) => {
    inbox.push(request.headers.authorization);
    response.end();
  });
  await new Promise(resolve => receiver.listen(0, '127.0.0.1', resolve));
  t.after(() => receiver.close());
  const address = 'http://127.0.0.1:' + receiver.address().port;
  const key = randomBytes(32);
  return {
    root, inbox, address, data: join(root, 'data'),
    local: { directory: join(root, 'vault'), key: () => key },
  };
}

function post(url, path, input = null) {
  return fetch(url + '/api/modules/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
}

async function call(url, path, input) {
  const response = await post(url, path, input);
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

const ref = 'bot';
const message = { channel: 'example', target: '群 A', message: '更新提醒' };
const available = { ref, available: true, source: 'local', exportable: false };

test('独立 Server 本机托管凭据，页面和发送记录只返回状态，渠道收到凭据', async t => {
  const { data, local, address, inbox } = await setup(t);
  const server = await serve(credentialProduct({ local }, address), data, 0);
  try {
    const { url } = server;
    const value = 'private-token';
    assert.deepEqual(await call(url, 'credentials/set', { ref, value }), available);
    assert.deepEqual(await call(url, 'credentials/status', { ref }), available);
    assert.deepEqual(await call(url, 'credentials/list'), [available]);
    const sent = await call(url, 'push/send', message);
    assert.deepEqual(sent.result, { status: 'accepted', receipt: 'ok' });
    assert.deepEqual(inbox, ['Bearer private-token']);
    assert.deepEqual(await call(url, 'push/list'), [sent]);
    assert.ok(!JSON.stringify(sent).includes(value));
  } finally { await server.close(); }
});

test('桌面页面接管独立 Server 的凭据并替换，Server 接管后能撤销且保留凭据引用', async t => {
  const { data, local, address, inbox, root } = await setup(t);
  const file = join(root, 'test-key');
  await writeFile(file, local.key(), { mode: 0o600 });
  const first = await serve(credentialProduct({ local }, address), data, 0);
  try {
    await call(first.url, 'credentials/set', { ref, value: 'first-token' });
  } finally { await first.close(); }
  const desktop = await runHostFixture(electron, 'credentials-desktop.cjs', [data, local.directory, file, address]);
  assert.deepEqual(desktop, { before: [available], updated: available, denied: 403 });
  const next = await serve(credentialProduct({ local }, address), data, 0);
  try {
    const { url } = next;
    assert.equal((await call(url, 'push/send', message)).result.status, 'accepted');
    const removed = await call(url, 'credentials/remove', { ref });
    assert.deepEqual(removed, { ref, available: false, exportable: false, reason: '凭据缺失，请重新授权' });
    assert.deepEqual(await call(url, 'credentials/list'), [removed]);
    assert.deepEqual((await call(url, 'push/send', message)).result, { status: 'unavailable', reason: removed.reason });
    assert.deepEqual(inbox, ['Bearer first-token', 'Bearer second-token', 'Bearer second-token']);
  } finally { await next.close(); }
});

test('只复制资料时保留引用，其他任务仍可完成，外部来源可恢复同一渠道', async t => {
  const { root, data, local, address, inbox } = await setup(t);
  const first = await serve(credentialProduct({ local }, address), data, 0);
  try {
    await call(first.url, 'credentials/set', { ref, value: 'old-token' });
  } finally { await first.close(); }
  const copied = join(root, 'copy');
  await cp(data, copied, { recursive: true });
  const ready = Promise.withResolvers();
  let token;
  const product = credentialProduct({
    external(name) {
      if (!token) throw new Error('external-private-failure');
      return name === ref ? token : undefined;
    },
  }, address);
  product.modules.push(createTasksModule([{
    name: '整理资料',
    trigger(submit) { ready.resolve(submit); },
    async run({ call }) { await call('push', 'list'); },
  }]));
  const next = await serve(product, copied, 0);
  try {
    const { url } = next;
    const [missing] = await call(url, 'credentials/list');
    assert.equal(missing.ref, ref);
    assert.equal(missing.available, false);
    assert.match(missing.reason, /重新授权/);
    const record = await call(url, 'push/send', message);
    assert.deepEqual(record.result, { status: 'unavailable', reason: missing.reason });
    assert.deepEqual(inbox, []);
    const id = await (await ready.promise)();
    const tasks = await waitForSettledTasks(name => call(url, name + '/list'), AbortSignal.timeout(5000));
    assert.deepEqual(tasks.map(item => [item.id, item.status]), [[id, 'completed']]);
    token = 'external-private-token';
    assert.deepEqual(await call(url, 'credentials/status', { ref }),
      { ref, available: true, source: 'external', exportable: false });
    assert.equal((await call(url, 'push/send', message)).result.status, 'accepted');
    assert.deepEqual(inbox, ['Bearer external-private-token']);
    assert.doesNotMatch(JSON.stringify(await call(url, 'push/list')), /private|old-token/);
  } finally { await next.close(); }
});

test('错误密钥不能取出凭据，只有允许迁移的本机凭据显示为可导出', async t => {
  const { data, local, address, inbox } = await setup(t);
  let key = local.key();
  let fallback;
  const product = credentialProduct({
    local: { ...local, key() {
      if (!key) throw new Error('private-key-service-error');
      return key;
    } },
    external: name => name === ref ? fallback : undefined,
    exportable: [ref],
  }, address);
  const server = await serve(product, data, 0);
  try {
    const { url } = server;
    const allowed = { ...available, exportable: true };
    assert.deepEqual(await call(url, 'credentials/set', { ref, value: 'original-token' }), allowed);
    key = randomBytes(32);
    const locked = await call(url, 'credentials/status', { ref });
    assert.deepEqual(locked, { ref, available: false, reason: '本机凭据库不可用，请重新授权', exportable: false });
    assert.equal((await call(url, 'push/send', message)).result.status, 'unavailable');
    key = undefined;
    const denied = await post(url, 'credentials/set', { ref, value: 'private-replacement' });
    assert.equal(denied.status, 400);
    assert.doesNotMatch(await denied.text(), /private/);
    fallback = 'other-token';
    assert.deepEqual(await call(url, 'credentials/status', { ref }),
      { ref, available: true, source: 'external', exportable: false });
    await call(url, 'push/send', message);
    key = local.key();
    assert.deepEqual(await call(url, 'credentials/list'), [allowed]);
    await call(url, 'push/send', message);
    assert.deepEqual(inbox, ['Bearer other-token', 'Bearer original-token']);
  } finally { await server.close(); }
});

test('直接请求受逐项授权限制，访客只能查询指定引用的状态，渠道报错不回显凭据', async t => {
  const { data, local, address, inbox } = await setup(t);
  const product = credentialProduct({ local }, address);
  product.managementAccess.credentials.remove = 'background';
  const session = openProduct(product, data);
  const request = (name, input, entry) => session.handle(new Request('http://127.0.0.1/api/modules/' + name, {
    method: 'POST', headers: { 'content-type': 'application/json', 'noyau-access': 'local' },
    body: JSON.stringify(input),
  }), entry);
  try {
    const set = 'credentials/set';
    const malformed = { ref, value: 'token-private\ninvalid' };
    assert.equal((await request(set, malformed, 'local')).status, 200);
    assert.equal((await request(set, { ref, value: 'guest-token' })).status, 403);
    assert.equal((await request('credentials/remove', { ref }, 'local')).status, 403);
    assert.equal((await request('credentials/list', null)).status, 403);
    assert.equal((await request('credentials/resolve', { ref }, 'local')).status, 404);
    assert.deepEqual((await (await request('credentials/status', { ref })).json()).data, available);
    const sent = await request('push/send', message);
    assert.equal(sent.status, 200);
    assert.deepEqual((await sent.json()).data.result, { status: 'failed', reason: '凭据格式无效' });
    assert.doesNotMatch(await (await request('push/list', null)).text(), /token-private/);
    assert.deepEqual(inbox, []);
  } finally { await session.close(); }
});
