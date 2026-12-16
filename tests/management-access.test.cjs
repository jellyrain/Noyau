const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { chromium } = require('playwright-core');
const { serve } = require('../src/packages/server');
const { createTransferModule } = require('../src/packages/transfer');
const { createTasksModule } = require('../src/packages/tasks');
const { waitForSettledTasks } = require('./fixtures/task-host.cjs');
const { openProduct } = require('../src/packages/core');
const { managementProduct, readWriteProduct } = require('./fixtures/management-product.cjs');

async function dataDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'noyau-management-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  return directory;
}

const post = (input = null, headers = {}) => ({
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(input),
});

test('仅后台的管理操作能由任务执行，页面不能冒充后台，拒绝后检查记录不变', async t => {
  const product = managementProduct('background');
  const ready = Promise.withResolvers();
  product.modules.push(createTasksModule([{
    name: '检查更新',
    trigger(submit) { ready.resolve(submit); },
    async run({ call }) { await call('updates', 'check'); },
  }]));
  const session = openProduct(product, await dataDirectory(t));
  try {
    session.startBackground();
    const id = await (await ready.promise)();
    const url = 'noyau://product/api/modules/';
    async function list(module) {
      const response = await session.handle(new Request(url + module + '/list', post()));
      return (await response.json()).data;
    }
    const tasks = await waitForSettledTasks(list, AbortSignal.timeout(5000));
    assert.deepEqual(tasks.map(record => [record.id, record.status]), [[id, 'completed']]);
    const records = await list('updates');
    assert.equal(records.length, 1);
    const denied = await session.handle(new Request(url + 'updates/check?access=background',
      post({ background: true }, { 'noyau-access': 'background' })));
    assert.equal(denied.status, 403);
    assert.deepEqual(await list('updates'), records);
  } finally { await session.close(); }
});

const cases = [
  { scope: undefined, local: 403, guest: 403 },
  { scope: 'background', local: 403, guest: 403 },
  { scope: 'local', local: 200, guest: 403 },
  { scope: 'guest', local: 200, guest: 200 },
];

async function checkPage(browser, url, expected, key) {
  const page = await browser.newPage();
  try {
    const check = url + '/api/modules/updates/check';
    if (key) {
      assert.equal((await page.request.post(check, { data: {} })).status(), 403);
      const verified = await page.request.post(url + '/api/server/verify', { data: { key } });
      assert.equal(verified.status(), 200);
      const access = await page.request.post(url + '/api/modules/system/setAccess', { data: { lan: false } });
      assert.equal(access.status(), 403);
    }
    await page.goto(url);
    await page.getByRole('button', { name: '手动检查' }).click();
    await page.getByText(expected === 200 ? '检查完成' : '检查失败 403').waitFor({ timeout: 3000 });
    const direct = await page.request.post(check, { data: { scope: 'background' }, headers: { 'noyau-access': 'local' } });
    assert.equal(direct.status(), expected);
    const records = await page.request.post(url + '/api/modules/updates/list', { data: {} });
    const count = (await records.json()).data.length;
    if (key) {
      const exported = await page.request.post(url + '/api/modules/transfer/export', { data: { tags: ['检查'] } });
      assert.equal(exported.status(), 200);
      assert.equal((await exported.json()).data, count);
    }
    return count;
  } finally { await page.close(); }
}

test('独立 Server 本机与已验证访客从页面和直接请求检查，只有授权入口能留下记录', async t => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
  t.after(() => browser.close());
  for (const { scope, local, guest } of cases) {
    const root = await dataDirectory(t);
    const product = managementProduct(scope);
    product.modules.push(createTransferModule({
      product: 'updates', file: join(root, 'checks.jsonl'), defaultTags: ['检查'],
      fields: { 'updates:check': { at: ['检查'] } },
    }));
    const server = await serve(product, join(root, 'data'), 0);
    try {
      const url = server.url;
      const access = await fetch(url + '/api/server/access', post({ lan: true }));
      assert.equal(access.status, 200);
      const urls = await (await fetch(url + '/api/server/urls')).json();
      const lan = urls.find(address => /^http:\/\/\d/.test(address)) ?? urls[0] ?? url.replace('127.0.0.1', '127.0.0.2');
      const { key } = await (await fetch(url + '/api/server/key', post({}))).json();
      const afterLocal = local === 200 ? 2 : 0;
      assert.equal(await checkPage(browser, url, local), afterLocal, String(scope));
      assert.equal(await checkPage(browser, lan, guest, key), afterLocal + (guest === 200 ? 2 : 0), String(scope));
    } finally { await server.close(); }
  }
});

test('启动时指出不存在的管理操作、未标记的授权目标和无效范围', async t => {
  const directory = await dataDirectory(t);
  const missing = managementProduct();
  missing.modules[0] = { ...missing.modules[0], management: ['chek'] };
  for (const [product, error] of [
    [missing, /updates\/chek/],
    [{ ...managementProduct(), managementAccess: { updates: { list: 'background' } } }, /updates\/list/],
    [managementProduct('lcoal'), /updates\/check/],
  ]) {
    assert.throws(() => openProduct(product, directory).close(), error);
  }
});

test('桌面页面与直接请求按本机范围检查，Server 接管后只读到已获授权的检查记录', async t => {
  for (const { scope, local } of cases) {
    const directory = await dataDirectory(t);
    const result = await runHostFixture(electron, 'management-desktop.cjs', [directory, scope ?? 'unset']);
    assert.deepEqual(result, { initial: [], text: local === 200 ? '检查完成' : '检查失败 403', direct: local });
    const server = await serve(managementProduct(scope), directory, 0);
    try {
      const records = await fetch(server.url + '/api/modules/updates/list', post());
      assert.equal((await records.json()).data.length, local === 200 ? 2 : 0);
    } finally { await server.close(); }
  }
});

test('按操作分别授权订阅读取和分步提交，省略入口时按访客判断', async t => {
  const product = managementProduct('guest');
  const [updates] = product.modules;
  product.modules[0] = {
    ...updates,
    management: ['check', 'list', 'clear'],
    observable: ['list'],
    actions: {
      clear(_, { transaction }) { return transaction(use => use(updates.models[0]).remove({})); },
    },
  };
  product.managementAccess.updates.list = 'local';
  const session = openProduct(product, await dataDirectory(t));
  try {
    const url = 'http://127.0.0.1/api/modules/updates/';
    const saved = await session.handle(new Request(url + 'check', post()));
    assert.equal(saved.status, 200);
    assert.equal((await session.handle(new Request(url + 'list'))).status, 403);
    assert.equal((await session.handle(new Request(url + 'clear', post()), 'local')).status, 403);
    const result = await session.handle(new Request(url + 'list'), 'local');
    assert.deepEqual((await result.json()).data, [(await saved.json()).data]);
  } finally { await session.close(); }
});

test('只注册读写模块的最小产品可由 Server、桌面 App、Server 依次接管同一资料目录', async t => {
  const directory = await dataDirectory(t);
  const first = await serve(readWriteProduct(), directory, 0);
  let saved;
  try {
    const response = await fetch(first.url + '/api/modules/updates/check', post());
    saved = (await response.json()).data;
  } finally { await first.close(); }
  const desktop = await runHostFixture(electron, 'management-desktop.cjs', [directory, 'plain']);
  assert.deepEqual(desktop, { initial: [saved], text: '检查完成', direct: 200 });
  const next = await serve(readWriteProduct(), directory, 0);
  try {
    const response = await fetch(next.url + '/api/modules/updates/list', post());
    const { data } = await response.json();
    assert.equal(data.length, 3);
    assert.ok(data.some(item => item.$ref === saved.$ref));
  } finally { await next.close(); }
});
