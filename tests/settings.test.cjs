const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { cp, link, mkdir, mkdtemp, readdir, rm, symlink, writeFile } = require('node:fs/promises');
const os = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct } = require('../src/packages/core');
const { serve } = require('../src/packages/server');
const { createCredentialsModule } = require('../src/packages/credentials');
const { createPushModule } = require('../src/packages/push');
const { createTasksModule } = require('../src/packages/tasks');
const { createThemeModule } = require('../src/packages/theme');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { settingsProduct, localSettingsProduct } = require('./fixtures/settings-product.cjs');

async function directory(t) {
  const root = await mkdtemp(join(os.tmpdir(), 'noyau-settings-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}

function request(session, operation, input, entry = 'local') {
  const request = new Request((session.url ?? 'noyau://product') + '/api/modules/settings/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  return session.url ? fetch(request) : session.handle(request, entry);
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

test('接管时迁移旧版排序，重开后沿用迁移结果，新资料只读默认值', async t => {
  const root = await directory(t);
  const data = join(root, 'first');
  const first = openProduct(settingsProduct(), data, { host: 'desktop' });
  try {
    await call(first, 'set', { key: 'sort', value: 'title' });
    assert.equal(await call(first, 'get', { key: 'sort' }), 'title');
  } finally { await first.close(); }
  const product = () => settingsProduct({
    sort: {
      scope: 'data', type: 'string', default: 'recent', version: 2,
      migrate: (value, from) => from + '-' + value,
    },
  });
  for (const host of ['server', 'desktop']) {
    const next = openProduct(product(), data, { host });
    try { assert.equal(await call(next, 'get', { key: 'sort' }), '1-title'); }
    finally { await next.close(); }
  }
  const other = openProduct(product(), join(root, 'second'));
  try {
    assert.equal(await call(other, 'get', { key: 'sort' }), 'recent');
    assert.equal(await call(other, 'set', { key: 'sort', value: 'name' }), 'name');
    assert.equal(await call(other, 'get', { key: 'sort' }), 'name');
  } finally { await other.close(); }
});

test('启动前和接管后只迁移一次本机代理、窗口宽度和监听端口', async t => {
  const root = await directory(t);
  const local = { product: 'reader', directory: join(root, 'local') };
  const data = join(root, 'first');
  const desktop = openProduct(localSettingsProduct(local.directory), data, { host: 'desktop' });
  try {
    await call(desktop, 'set', { key: 'width', value: 800 });
    await call(desktop, 'set', { key: 'proxy', value: 'system' });
  } finally { await desktop.close(); }
  const server = openProduct(localSettingsProduct(local.directory), data, { host: 'server' });
  try { await call(server, 'set', { key: 'port', value: 3211 }); }
  finally { await server.close(); }
  const product = () => settingsProduct({
    proxy: { scope: 'local', type: 'boolean', default: false, version: 2, migrate: value => value === 'system' },
    width: { scope: 'desktop', type: 'number', default: 700, version: 2, migrate: n => n + 20 },
    port: { scope: 'server', type: 'number', default: 3000, version: 2, migrate: n => n + 1 },
  }, local);
  const second = join(root, 'second');
  const { modules: [settings], page } = product();
  const context = { host: 'server', directory: second, page };
  assert.equal(settings.readLocal('port', context), 3212);
  assert.throws(() => settings.readLocal('width', context), /运行端/);
  for (const host of ['desktop', 'server']) {
    const next = openProduct(product(), second, { host });
    try {
      assert.equal(await call(next, 'get', { key: 'proxy' }), true);
      if (host === 'desktop') assert.equal(await call(next, 'get', { key: 'width' }), 820);
      else assert.equal(await call(next, 'get', { key: 'port' }), 3212);
      await call(next, 'set', { key: 'proxy', value: true });
    } finally { await next.close(); }
  }
  assert.equal(settings.readLocal('width', { ...context, host: 'desktop' }), 820);
  assert.equal(settings.readLocal('proxy', context), true);
});

test('迁移结果无效或转换抛错时指出具体设置，旧版仍能读回有效值', async t => {
  const root = await directory(t);
  const local = { product: 'reader', directory: join(root, 'local') };
  const data = join(root, 'data');
  const account = { scope: 'data', type: 'credentialRef', refs: ['first', 'second'], default: 'first' };
  const old = () => settingsProduct({ account, proxy: { scope: 'local', type: 'string', default: 'direct' },
    port: { scope: 'server', type: 'number', default: 3000 } }, local);
  const first = openProduct(old(), data, { host: 'server' });
  const values = { sort: 'title', account: 'second', proxy: 'system', port: 3211 };
  try {
    for (const [key, value] of Object.entries(values)) await call(first, 'set', { key, value });
  } finally { await first.close(); }
  const next = settingsProduct({
    sort: { scope: 'data', type: 'number', default: 0, version: 2, migrate: () => 'not-number' },
    account: { ...account, version: 2, migrate: () => 'private-token' },
    proxy: { scope: 'local', type: 'string', default: 'direct', version: 2, migrate() { throw new Error('private-token'); } },
    port: { scope: 'server', type: 'number', default: 3000, version: 2,
      migrate: () => 70000, validate: n => n > 65535 ? '端口超出范围' : undefined },
  }, local);
  const context = { host: 'server', directory: data, page: next.page };
  assert.throws(() => next.modules[0].readLocal('port', context), /port.*端口超出范围/);
  const invalid = openProduct(next, data, { host: 'server' });
  try {
    for (const [key, reason] of Object.entries({ sort: /类型/, account: /凭据引用/, port: /端口超出范围/, proxy: /迁移/ })) {
      const response = await request(invalid, 'get', { key });
      assert.equal(response.status, 400);
      const message = await response.text();
      assert.match(message, reason);
      assert.ok(message.includes(key));
      assert.doesNotMatch(message, /private-token/);
    }
  } finally { await invalid.close(); }
  const broken = openProduct(settingsProduct({
    sort: {
      scope: 'data', type: 'string', default: 'updated', version: 2, migrate: value => value,
      validate(value) { if (value === 'title') throw new Error('private-token'); },
    },
  }), data);
  try {
    const response = await request(broken, 'get', { key: 'sort' });
    assert.equal(response.status, 400);
    const message = await response.text();
    assert.match(message, /校验.*sort/);
    assert.doesNotMatch(message, /private-token/);
  } finally { await broken.close(); }
  const back = openProduct(old(), data, { host: 'server' });
  try {
    for (const [key, value] of Object.entries(values)) assert.equal(await call(back, 'get', { key }), value);
  } finally { await back.close(); }
});

test('缺少迁移规则或旧版重新打开时提示版本，旧声明无法覆盖已经迁移的偏好', async t => {
  const root = await directory(t);
  const local = { product: 'reader', directory: join(root, 'local') };
  const data = join(root, 'data');
  const open = options => openProduct(settingsProduct({
    sort: { scope: 'data', type: 'string', default: 'updated', ...options },
    proxy: { scope: 'local', type: 'string', default: 'direct', ...options },
  }, local), data);
  const keys = ['sort', 'proxy'];
  const original = open({ version: 2 });
  try {
    for (const key of keys) await call(original, 'set', { key, value: 'old' });
  } finally { await original.close(); }
  const missing = open({ version: 4 });
  try {
    for (const key of keys) {
      const denied = await request(missing, 'get', { key });
      assert.equal(denied.status, 400);
      assert.match(await denied.text(), /缺少.*迁移.*2.*4/);
    }
  } finally { await missing.close(); }
  const current = { version: 4, migrate: (value, from) => value + '-' + from };
  const updated = open(current);
  try {
    for (const key of keys) assert.equal(await call(updated, 'get', { key }), 'old-2');
  } finally { await updated.close(); }
  const stale = open({ version: 2 });
  try {
    for (const key of keys) {
      for (const operation of ['get', 'set']) {
        const denied = await request(stale, operation, { key, value: 'stale' });
        assert.equal(denied.status, 400);
        assert.match(await denied.text(), /版本.*4.*2/);
      }
    }
  } finally { await stale.close(); }
  const next = open(current);
  try {
    for (const key of keys) assert.equal(await call(next, 'get', { key }), 'old-2');
  } finally { await next.close(); }
});

test('拒绝异步的迁移和校验，保留原值', async t => {
  const root = await directory(t);
  const first = openProduct(settingsProduct(), root);
  try { await call(first, 'set', { key: 'sort', value: 'title' }); }
  finally { await first.close(); }
  for (const rule of [
    { async migrate() { throw new Error('异步转换失败'); } },
    { validate(value) { if (value === 'title') return Promise.reject(new Error('异步校验失败')); } },
  ]) {
    const session = openProduct(settingsProduct({
      sort: { scope: 'data', type: 'string', default: 'updated', version: 2, migrate: value => value, ...rule },
    }), root);
    try {
      const response = await request(session, 'get', { key: 'sort' });
      assert.equal(response.status, 400);
      assert.match(await response.text(), /同步.*sort/);
    } finally { await session.close(); }
  }
  const back = openProduct(settingsProduct(), root);
  try { assert.equal(await call(back, 'get', { key: 'sort' }), 'title'); }
  finally { await back.close(); }
});

test('同一范围内包含较新版本时拒绝整次重置，不丢失其他设置', async t => {
  const root = await directory(t);
  const local = { product: 'reader', directory: join(root, 'local') };
  const data = join(root, 'data');
  function open(version) {
    const product = settingsProduct({
      pageSize: { scope: 'data', type: 'number', default: 10, version },
      proxy: { scope: 'local', type: 'string', default: 'direct' },
      timeout: { scope: 'local', type: 'number', default: 300, version },
    }, local);
    product.managementAccess.settings.resetData = 'local';
    product.managementAccess.settings.resetLocal = 'local';
    return openProduct(product, data);
  }
  const values = { sort: 'title', pageSize: 50, proxy: 'system', timeout: 600 };
  const first = open(2);
  try {
    for (const [key, value] of Object.entries(values)) await call(first, 'set', { key, value });
  } finally { await first.close(); }
  const old = open(1);
  try {
    for (const op of ['resetData', 'resetLocal']) assert.equal((await request(old, op, null)).status, 400);
  } finally { await old.close(); }
  const back = open(2);
  try {
    for (const [key, value] of Object.entries(values)) assert.equal(await call(back, 'get', { key }), value);
  } finally { await back.close(); }
});

test('重置随资料设置只移除已声明的偏好，保留凭据、执行计划、主题选择和推送目标', async t => {
  const root = await directory(t);
  const data = join(root, 'data');
  const old = { scope: 'data', type: 'boolean', default: true };
  const first = openProduct(settingsProduct({ old }), data);
  try { await call(first, 'set', { key: 'old', value: false }); }
  finally { await first.close(); }
  const key = randomBytes(32);
  const credentials = createCredentialsModule({ local: { directory: join(root, 'vault'), key: () => key } });
  const product = settingsProduct({
    account: { scope: 'data', type: 'credentialRef', refs: ['personal', 'work'], default: 'personal' },
  });
  product.modules.push(credentials, createThemeModule({ themes: ['light', 'dark'], defaultTheme: 'light' }),
    createTasksModule([{ name: '检查', run() {} }]),
    createPushModule([{ id: 'inbox', availability: () => ({ available: true }), send() {} }], { managed: true }));
  product.managementAccess.settings.resetData = 'local';
  product.managementAccess.credentials = { set: 'local' };
  product.managementAccess.tasks = { createPlan: 'local', listPlans: 'local' };
  product.managementAccess.push = { configure: 'local', channels: 'local' };
  const session = openProduct(product, data);
  async function operation(path, input = null) {
    const response = await session.handle(new Request('noyau://product/api/modules/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), 'local');
    assert.equal(response.status, 200, path);
    return (await response.json()).data;
  }
  try {
    await operation('credentials/set', { ref: 'work', value: 'private-token' });
    await operation('theme/select', 'dark');
    const plan = await operation('tasks/createPlan', { name: '检查', kind: 'daily', time: '09:00', timeZone: 'UTC' });
    await operation('push/configure', { channel: 'inbox', target: '值班组' });
    await call(session, 'set', { key: 'account', value: 'work' });
    await call(session, 'set', { key: 'sort', value: 'title' });
    assert.equal(await call(session, 'resetData', null), 2);
    assert.equal(await call(session, 'resetData', null), 0);
    assert.equal(await call(session, 'get', { key: 'account' }), 'personal');
    assert.equal(await call(session, 'get', { key: 'sort' }), 'updated');
    assert.equal((await credentials.resolve('work')).value, 'private-token');
    assert.equal(await operation('theme/current'), 'dark');
    assert.deepEqual(await operation('tasks/listPlans'), [plan]);
    assert.equal((await operation('push/channels'))[0].target, '值班组');
  } finally { await session.close(); }
  const next = openProduct(settingsProduct({ old, sort: { scope: 'data', type: 'string', default: 'created' } }), data);
  try {
    assert.equal(await call(next, 'get', { key: 'old' }), false);
    assert.equal(await call(next, 'get', { key: 'sort' }), 'created');
  } finally { await next.close(); }
});

test('四种重置分别授权，两端只能重置适用范围，访客不能借用读写权限', async t => {
  const root = await directory(t);
  const local = join(root, 'local');
  const data = join(root, 'data');
  function open(host, access) {
    const entry = localSettingsProduct(local);
    entry.managementAccess.settings = { get: 'guest', set: 'guest', ...access };
    return openProduct(entry, data, { host });
  }
  const first = open('server');
  try {
    for (const [key, value] of Object.entries({ sort: 'title', proxy: 'system', port: 3211 })) {
      await call(first, 'set', { key, value });
    }
    for (const op of ['resetData', 'resetLocal', 'resetServer', 'resetDesktop']) {
      assert.equal((await request(first, op, null)).status, 403);
    }
  } finally { await first.close(); }
  const grants = { resetData: 'local', resetLocal: 'local', resetDesktop: 'local', resetServer: 'local' };
  const desktop = open('desktop', grants);
  try {
    await call(desktop, 'set', { key: 'width', value: 800 });
    for (const op of Object.keys(grants)) assert.equal((await request(desktop, op, null, 'guest')).status, 403);
    assert.equal((await request(desktop, 'resetServer', { host: 'server' })).status, 400);
    assert.equal(await call(desktop, 'get', { key: 'proxy' }), 'system');
    assert.equal(await call(desktop, 'resetLocal', null), 1);
    assert.equal(await call(desktop, 'get', { key: 'proxy' }), 'direct');
    assert.equal(await call(desktop, 'get', { key: 'sort' }), 'title');
    assert.equal(await call(desktop, 'get', { key: 'width' }), 800);
    await call(desktop, 'set', { key: 'proxy', value: 'shared' });
  } finally { await desktop.close(); }
  const server = open('server', grants);
  try {
    assert.equal((await request(server, 'resetDesktop', { host: 'desktop' })).status, 400);
    assert.equal(await call(server, 'resetData', null), 1);
    assert.equal(await call(server, 'get', { key: 'sort' }), 'updated');
    assert.equal(await call(server, 'get', { key: 'port' }), 3211);
    assert.equal(await call(server, 'resetServer', null), 1);
    assert.equal(await call(server, 'get', { key: 'port' }), 3210);
    assert.equal(await call(server, 'get', { key: 'proxy' }), 'shared');
  } finally { await server.close(); }
  const next = open('desktop', { resetDesktop: 'local' });
  try {
    assert.equal((await request(next, 'resetLocal', null)).status, 403);
    assert.equal(await call(next, 'get', { key: 'width' }), 800);
    assert.equal(await call(next, 'resetDesktop', null), 1);
    assert.equal(await call(next, 'get', { key: 'width' }), 760);
    assert.equal(await call(next, 'get', { key: 'proxy' }), 'shared');
  } finally { await next.close(); }
});

test('同时打开两份资料时共用本机代理，列表排序各自保留', async t => {
  const root = await directory(t);
  const product = () => settingsProduct({
    proxy: { scope: 'local', type: 'string', default: 'direct' },
  }, { product: 'reader', directory: join(root, 'local') });
  const first = openProduct(product(), join(root, 'first'));
  const second = openProduct(product(), join(root, 'second'));
  try {
    assert.equal(await call(first, 'get', { key: 'proxy' }), 'direct');
    await call(first, 'set', { key: 'sort', value: 'title' });
    await call(first, 'set', { key: 'proxy', value: 'http://127.0.0.1:8080' });
    assert.equal(await call(second, 'get', { key: 'sort' }), 'updated');
    assert.equal(await call(second, 'get', { key: 'proxy' }), 'http://127.0.0.1:8080');
    await call(second, 'set', { key: 'proxy', value: 'system' });
    assert.equal(await call(first, 'get', { key: 'proxy' }), 'system');
    assert.equal(await call(first, 'get', { key: 'sort' }), 'title');
  } finally { await first.close(); await second.close(); }
  const next = openProduct(product(), join(root, 'third'));
  try {
    assert.equal(await call(next, 'get', { key: 'proxy' }), 'system');
  } finally { await next.close(); }
});

test('多个进程分别打开不同资料并发保存本机设置，重开后各项写入均保留', async t => {
  const root = await directory(t);
  const local = { product: 'reader', directory: join(root, 'local') };
  const keys = ['limit', 'timeout', 'delay'];
  const writers = await Promise.allSettled(keys.map(key =>
    runHostFixture(process.execPath, 'settings-writer.cjs', [local.directory, join(root, key), key])));
  for (const writer of writers) if (writer.status === 'rejected') throw writer.reason;
  const settings = Object.fromEntries(keys.map(key => [key, { scope: 'local', type: 'number', default: 0 }]));
  const next = openProduct(settingsProduct(settings, local), join(root, 'next'));
  try {
    for (const key of keys) assert.equal(await call(next, 'get', { key }), 20);
  } finally { await next.close(); }
});

test('本机代理的读写与重置按机器、系统用户和产品隔离，复制资料只带走排序', async t => {
  const root = await directory(t);
  const first = join(root, 'first');
  const copy = join(root, 'copy');
  const local = join(root, 'local');
  const user = os.userInfo();
  let machine = 'home';
  let username = 'alice';
  t.mock.method(os, 'hostname', () => machine);
  t.mock.method(os, 'userInfo', () => ({ ...user, username }));
  function open(data, product = 'reader') {
    const entry = settingsProduct({
      proxy: { scope: 'local', type: 'string', default: 'direct' },
    }, { product, directory: local });
    entry.managementAccess.settings.resetLocal = 'local';
    entry.managementAccess.settings.resetData = 'local';
    return openProduct(entry, data);
  }
  const original = open(first);
  try {
    await call(original, 'set', { key: 'sort', value: 'title' });
    await call(original, 'set', { key: 'proxy', value: 'home-proxy' });
  } finally { await original.close(); }
  await cp(first, copy, { recursive: true });
  for (const [pc, name, product] of [['home', 'alice', 'writer'], ['home', 'bob', 'reader'], ['work', 'alice', 'reader']]) {
    machine = pc;
    username = name;
    const next = open(first, product);
    try {
      assert.equal(await call(next, 'get', { key: 'sort' }), 'title');
      assert.equal(await call(next, 'get', { key: 'proxy' }), 'direct');
      await call(next, 'set', { key: 'proxy', value: 'other-proxy' });
    } finally { await next.close(); }
  }
  const moved = open(copy);
  try {
    assert.equal(await call(moved, 'get', { key: 'sort' }), 'title');
    assert.equal(await call(moved, 'get', { key: 'proxy' }), 'other-proxy');
    assert.equal(await call(moved, 'resetData', null), 1);
    assert.equal(await call(moved, 'get', { key: 'sort' }), 'updated');
    assert.equal(await call(moved, 'resetLocal', null), 1);
    assert.equal(await call(moved, 'get', { key: 'proxy' }), 'direct');
  } finally { await moved.close(); }
  machine = 'home';
  for (const [name, product] of [['bob', 'reader'], ['alice', 'writer']]) {
    username = name;
    const next = open(first, product);
    try {
      assert.equal(await call(next, 'get', { key: 'proxy' }), 'other-proxy');
      assert.equal(await call(next, 'resetLocal', null), 1);
    } finally { await next.close(); }
  }
  const back = open(first);
  try {
    assert.equal(await call(back, 'get', { key: 'proxy' }), 'home-proxy');
    assert.equal(await call(back, 'get', { key: 'sort' }), 'title');
  } finally { await back.close(); }
});

test('本机设置不能存放在资料、产品页面或验证页面目录及其别名内', async t => {
  const root = await directory(t);
  const data = join(root, 'data');
  const page = join(root, 'page');
  const verificationPage = join(root, 'verify');
  const alias = join(root, 'alias');
  await mkdir(data);
  await symlink(data, alias, 'junction');
  for (const dir of [page, verificationPage]) {
    await mkdir(dir);
    await writeFile(join(dir, 'index.html'), '<!doctype html>');
  }
  for (const dir of [data, alias, page, verificationPage]) {
    const entry = localSettingsProduct(join(dir, 'local'));
    const session = openProduct({ ...entry, page, verificationPage }, data);
    try {
      assert.equal((await request(session, 'get', { key: 'proxy' })).status, 400);
      assert.equal((await request(session, 'set', { key: 'proxy', value: 'private' })).status, 400);
      assert.ok(!(await readdir(dir)).includes('local'));
    } finally { await session.close(); }
  }
});

test('本机设置文件被硬链接到资料目录后不再写入', async t => {
  const root = await directory(t);
  const local = join(root, 'local');
  const data = join(root, 'data');
  const session = openProduct(localSettingsProduct(local), data);
  try {
    await call(session, 'set', { key: 'proxy', value: 'direct' });
    for (const file of await readdir(local)) await link(join(local, file), join(data, file));
    assert.equal((await request(session, 'set', { key: 'proxy', value: 'private' })).status, 400);
    assert.equal((await request(session, 'get', { key: 'proxy' })).status, 400);
  } finally { await session.close(); }
});

test('本机目录不可用时不回显本机路径，不把设置写入资料', async t => {
  const root = await directory(t);
  const local = join(root, 'private-directory');
  const data = join(root, 'data');
  await writeFile(local, 'blocked');
  const session = openProduct(localSettingsProduct(local), data);
  try {
    const result = await request(session, 'set', { key: 'proxy', value: 'sensitive' });
    assert.equal(result.status, 400);
    assert.doesNotMatch(await result.text(), /private-directory|sensitive/);
    assert.equal(await call(session, 'get', { key: 'sort' }), 'updated');
  } finally { await session.close(); }
  const next = openProduct(settingsProduct({ proxy: { scope: 'data', type: 'string', default: 'direct' } }), data);
  try {
    assert.equal(await call(next, 'get', { key: 'proxy' }), 'direct');
  } finally { await next.close(); }
});

test('重新声明同名设置的范围不会读写其他范围的保存值', async t => {
  const root = await directory(t);
  const local = { directory: join(root, 'local'), product: 'reader' };
  async function check(scope, expected) {
    const entry = settingsProduct({ size: { scope, type: 'string', default: 'auto' } }, local);
    const session = openProduct(entry, join(root, 'data'), { host: scope === 'desktop' ? 'desktop' : 'server' });
    try {
      assert.equal(await call(session, 'get', { key: 'size' }), expected);
      await call(session, 'set', { key: 'size', value: scope });
    } finally { await session.close(); }
  }
  const scopes = ['data', 'local', 'desktop', 'server'];
  for (const scope of scopes) await check(scope, 'auto');
  for (const scope of scopes) await check(scope, scope);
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

test('拒绝无效的设置版本和迁移规则', () => {
  const sort = { scope: 'data', type: 'string', default: 'updated' };
  for (const version of [null, '2', 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => settingsProduct({ sort: { ...sort, version } }), /版本.*sort/);
  }
  assert.throws(() => settingsProduct({ sort: { ...sort, version: 2, migrate: true } }), /迁移.*sort/);
  assert.throws(() => settingsProduct({ sort: { ...sort, migrate: value => value } }), /迁移.*sort/);
});

test('声明本机设置时须提供有效的产品标识和本机目录', () => {
  const settings = { proxy: { scope: 'local', type: 'string', default: 'direct' } };
  for (const local of [undefined, {}, { product: '', directory: os.tmpdir() }, { product: 'reader', directory: ' ' }]) {
    assert.throws(() => settingsProduct(settings, local), /本机设置/);
  }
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

test('页面不能伪造本机身份、后台权限或凭据引用', async t => {
  const root = await directory(t);
  const local = { product: 'reader', directory: join(root, 'local') };
  const account = { scope: 'local', type: 'credentialRef', refs: ['first', 'second'], default: 'first' };
  const product = settingsProduct({ account }, local);
  delete product.managementAccess;
  const saved = Promise.withResolvers();
  product.modules.push({
    id: 'reader', operations: {},
    async background({ call }) {
      try { saved.resolve(await call('settings', 'set', { key: 'account', value: 'second' })); }
      catch (error) { saved.reject(error); }
    },
  });
  const first = openProduct(product, join(root, 'first'));
  const spoofed = { key: 'account', scope: 'data', host: 'server', background: true, product: 'other' };
  try {
    first.startBackground();
    assert.equal(await saved.promise, 'second');
    for (const entry of ['guest', 'local']) {
      assert.equal((await request(first, 'get', spoofed, entry)).status, 403);
      assert.equal((await request(first, 'set', { ...spoofed, value: 'first' }, entry)).status, 403);
    }
  } finally { await first.close(); }
  const second = openProduct(settingsProduct({ account }, local), join(root, 'second'));
  try {
    assert.equal((await request(second, 'get', spoofed, 'guest')).status, 403);
    assert.equal((await request(second, 'set', { ...spoofed, value: 'first' }, 'guest')).status, 403);
    for (const value of ['secret-value', { ref: 'first', value: 'secret-value' }]) {
      const denied = await request(second, 'set', { ...spoofed, value });
      assert.equal(denied.status, 400);
      assert.doesNotMatch(await denied.text(), /secret-value/);
    }
    assert.equal(await call(second, 'get', spoofed), 'second');
  } finally { await second.close(); }
});

test('启动前读取本机设置，用已保存的端口重新启动独立 Server', async t => {
  const root = await directory(t);
  const local = join(root, 'local');
  const data = join(root, 'data');
  const product = localSettingsProduct(local);
  const context = { host: 'server', directory: data, page: product.page };
  const settings = product.modules[0];
  assert.equal(settings.readLocal('port', context), 3210);
  assert.equal(settings.readLocal('proxy', context), 'direct');
  assert.throws(() => settings.readLocal('width', context), /运行端/);
  assert.throws(() => settings.readLocal('sort', context), /随资料/);
  assert.throws(() => settings.readLocal('port', { ...context, directory: local }), /资料目录/);
  const first = await serve(product, data, 0);
  const port = Number(new URL(first.url).port);
  try {
    const direct = await request(first, 'readLocal', { key: 'port' });
    assert.equal(direct.status, 404);
    assert.equal(await call(first, 'set', { key: 'port', value: port }), port);
  } finally { await first.close(); }
  const next = localSettingsProduct(local);
  const reopened = await serve(next, data, next.modules[0].readLocal('port', context));
  try {
    assert.equal(Number(new URL(reopened.url).port), port);
  } finally { await reopened.close(); }
  const changed = settingsProduct({
    port: { scope: 'server', type: 'number', default: 0, validate: value => value === port ? '端口已禁用' : undefined },
  }, { directory: local, product: 'reader' });
  assert.throws(() => changed.modules[0].readLocal('port', context), /端口已禁用/);
});

test('两端共用代理，桌面窗口宽度和独立 Server 端口只能由各自运行端读写', async t => {
  const root = await directory(t);
  const data = join(root, 'data');
  const local = join(root, 'local');
  const product = localSettingsProduct(local);
  const first = await serve(product, data, 0);
  try {
    assert.equal(await call(first, 'get', { key: 'port' }), 3210);
    await call(first, 'set', { key: 'port', value: 8080 });
    await call(first, 'set', { key: 'proxy', value: 'system' });
  } finally { await first.close(); }
  const desktop = await runHostFixture(electron, 'settings-desktop.cjs', [JSON.stringify({ data, local })]);
  assert.deepEqual(desktop, { proxy: 'system', before: 760, saved: 800, width: 760, readPort: 400, writePort: 400 });
  const next = await serve(product, data, 0);
  try {
    assert.equal((await request(next, 'get', { key: 'width', host: 'desktop' })).status, 400);
    assert.equal((await request(next, 'set', { key: 'width', value: 640, scope: 'server' })).status, 400);
    const invalid = await request(next, 'set', { key: 'port', value: 70000 });
    assert.equal(invalid.status, 400);
    assert.match(await invalid.text(), /端口无效/);
    assert.equal(await call(next, 'get', { key: 'port' }), 8080);
  } finally { await next.close(); }
  const reopened = await runHostFixture(electron, 'settings-desktop.cjs', [JSON.stringify({ data: join(root, 'second'), local })]);
  assert.equal(reopened.before, 800);
  assert.equal(reopened.width, 800);
});

test('独立 Server 和桌面 App 轮流接管同一资料目录，沿用上次保存的列表排序', async t => {
  const root = await directory(t);
  async function useServer(operation, input) {
    const server = await serve(settingsProduct(), root, 0);
    try {
      return await call(server, operation, input);
    } finally { await server.close(); }
  }
  assert.equal(await useServer('set', { key: 'sort', value: 'title' }), 'title');
  const desktop = await runHostFixture(electron, 'settings-desktop.cjs', [JSON.stringify({ data: root })]);
  assert.deepEqual(desktop, { before: 'title', saved: 'created' });
  assert.equal(await useServer('get', { key: 'sort' }), 'created');
});
