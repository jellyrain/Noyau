const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct } = require('../src/packages/core');
const { serve } = require('../src/packages/server');
const { createCredentialsModule } = require('../src/packages/credentials');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { settingsProduct } = require('./fixtures/settings-product.cjs');

async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-settings-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}

function request(session, operation, input, entry = 'local') {
  return session.handle(new Request('noyau://product/api/modules/settings/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }), entry);
}

async function call(session, operation, input) {
  const response = await request(session, operation, input);
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

test('随资料设置尚未保存时返回产品声明的默认值', async t => {
  const session = openProduct(settingsProduct(), await directory(t));
  try {
    assert.equal(await call(session, 'get', { key: 'sort' }), 'updated');
  } finally { await session.close(); }
});

test('保存列表排序后重开读取原值，另一份资料按自己的偏好排序', async t => {
  const root = await directory(t);
  const first = openProduct(settingsProduct(), join(root, 'first'));
  try {
    assert.equal(await call(first, 'set', { key: 'sort', value: 'title' }), 'title');
  } finally { await first.close(); }
  const second = openProduct(settingsProduct(), join(root, 'second'));
  try {
    assert.equal(await call(second, 'get', { key: 'sort' }), 'updated');
    await call(second, 'set', { key: 'sort', value: 'created' });
  } finally { await second.close(); }
  const reopened = openProduct(settingsProduct(), join(root, 'first'));
  try {
    assert.equal(await call(reopened, 'get', { key: 'sort' }), 'title');
  } finally { await reopened.close(); }
});

test('类型不符或校验未通过时说明原因并保留已保存的排序', async t => {
  const session = openProduct(settingsProduct(), await directory(t));
  try {
    await call(session, 'set', { key: 'sort', value: 'title' });
    for (const [value, reason] of [[true, /类型/], ['bad', /不支持这种排序方式/]]) {
      const response = await request(session, 'set', { key: 'sort', value });
      assert.equal(response.status, 400);
      assert.match(await response.text(), reason);
      assert.equal(await call(session, 'get', { key: 'sort' }), 'title');
    }
  } finally { await session.close(); }
});

test('数值和开关分别校验，允许保存 0 和 false', async t => {
  const product = settingsProduct({
    limit: { scope: 'data', type: 'number', default: 5, validate: n => n >= 0 ? undefined : '不能为负' },
    pinned: { scope: 'data', type: 'boolean', default: true },
  });
  const session = openProduct(product, await directory(t));
  try {
    for (const [key, value, invalid] of [['limit', 0, ['0', -1]], ['pinned', false, ['false', 0]]]) {
      assert.equal(await call(session, 'set', { key, value }), value);
      for (const other of invalid) assert.equal((await request(session, 'set', { key, value: other })).status, 400);
      assert.equal(await call(session, 'get', { key }), value);
    }
  } finally { await session.close(); }
});

test('注册时拒绝无效的设置名称、范围、默认值和校验声明', () => {
  const normal = { scope: 'data', type: 'string', default: 'title' };
  assert.throws(() => settingsProduct({ ' ': normal }), /名称/);
  assert.throws(() => settingsProduct({ order: { ...normal, scope: 'all' } }), /范围/);
  assert.throws(() => settingsProduct({ order: { ...normal, type: 'secret' } }), /类型/);
  assert.throws(() => settingsProduct({ order: { ...normal, default: 3 } }), /类型/);
  assert.throws(() => settingsProduct({ order: { ...normal, validate: true } }), /校验/);
  assert.throws(() => settingsProduct({ order: { ...normal, validate: () => '排序无效' } }), /排序无效/);
});

test('只接受已声明的凭据引用，普通设置读不到凭据原文', async t => {
  const root = await directory(t);
  const account = { scope: 'data', type: 'credentialRef', refs: ['primary', 'backup'], default: 'primary' };
  const product = settingsProduct({ account });
  const secret = 'private-token';
  const credentials = createCredentialsModule({ external: ref => ref === 'backup' ? secret : undefined });
  product.modules.push(credentials);
  const session = openProduct(product, root);
  try {
    const ref = await call(session, 'set', { key: 'account', value: 'backup' });
    assert.equal(ref, 'backup');
    assert.equal((await credentials.resolve(ref)).value, secret);
    for (const value of [secret, { ref, value: secret }]) {
      const denied = await request(session, 'set', { key: 'account', value });
      assert.equal(denied.status, 400);
      assert.doesNotMatch(await denied.text(), /private-token/);
    }
    assert.equal((await request(session, 'get', { key: 'backup' })).status, 400);
  } finally { await session.close(); }
  const next = openProduct(settingsProduct({ account }), root);
  try {
    assert.equal(await call(next, 'get', { key: 'account' }), 'backup');
  } finally { await next.close(); }
});

test('重开后不能读出声明已移除的项或不再允许的凭据引用', async t => {
  const root = await directory(t);
  const account = { scope: 'data', type: 'credentialRef', refs: ['first', 'second'], default: 'first' };
  const first = openProduct(settingsProduct({ account, old: { scope: 'data', type: 'number', default: 1 } }), root);
  try {
    await call(first, 'set', { key: 'account', value: 'second' });
    await call(first, 'set', { key: 'old', value: 2 });
  } finally { await first.close(); }
  const next = openProduct(settingsProduct({ account: { ...account, refs: ['first'] } }), root);
  try {
    const response = await request(next, 'get', { key: 'account' });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /凭据引用/);
    for (const key of ['old', 'toString', 'theme', 'tasks', 'push']) {
      assert.equal((await request(next, 'get', { key })).status, 400);
      assert.equal((await request(next, 'set', { key, value: 3 })).status, 400);
    }
  } finally { await next.close(); }
});

test('未授权时仅后台可操作，开放访客读取后仍拒绝访客直接写入', async t => {
  const root = await directory(t);
  const product = settingsProduct();
  delete product.managementAccess;
  const saved = Promise.withResolvers();
  product.modules.push({
    id: 'reader',
    operations: {},
    async background({ call }) {
      try {
        await call('settings', 'set', { key: 'sort', value: 'title' });
        saved.resolve(await call('settings', 'get', { key: 'sort' }));
      } catch (error) { saved.reject(error); }
    },
  });
  const first = openProduct(product, root);
  try {
    first.startBackground();
    assert.equal(await saved.promise, 'title');
    assert.equal((await request(first, 'get', { key: 'sort' })).status, 403);
    assert.equal((await request(first, 'set', { key: 'sort', value: 'updated', background: true })).status, 403);
  } finally { await first.close(); }
  const shared = settingsProduct();
  shared.managementAccess.settings.get = 'guest';
  const next = openProduct(shared, root);
  try {
    const response = await request(next, 'get', { key: 'sort' }, 'guest');
    assert.equal((await response.json()).data, 'title');
    const denied = await request(next, 'set', { key: 'sort', value: 'created', access: 'local' }, 'guest');
    assert.equal(denied.status, 403);
    assert.equal(await call(next, 'get', { key: 'sort' }), 'title');
  } finally { await next.close(); }
});

test('独立 Server 和桌面 App 轮流接管同一资料目录，沿用上次保存的列表排序', async t => {
  const root = await directory(t);
  async function useServer(operation, input) {
    const server = await serve(settingsProduct(), root, 0);
    try {
      const response = await fetch(server.url + '/api/modules/settings/' + operation, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
      });
      assert.equal(response.status, 200);
      return (await response.json()).data;
    } finally { await server.close(); }
  }
  assert.equal(await useServer('set', { key: 'sort', value: 'title' }), 'title');
  const desktop = await runHostFixture(electron, 'settings-desktop.cjs', [root]);
  assert.deepEqual(desktop, { before: 'title', saved: 'created' });
  assert.equal(await useServer('get', { key: 'sort' }), 'created');
});
