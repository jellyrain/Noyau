const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { cp, mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises');
const { tmpdir, networkInterfaces } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');
const { serve } = require('../src/packages/server');
const { createNotesProduct } = require('../src/examples/notes');
const { check } = require('./fixtures/acceptance.cjs');
const { createProduct } = require('./fixtures/scheduled-notes.cjs');

const post = body => ({
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

async function fixture(t, withAccessPages = false) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-access-'));
  const page = join(root, 'public');
  await mkdir(page);
  await writeFile(join(page, 'index.html'), '<h1>产品首页</h1>');
  let value = '产品资料';
  const product = { page, modules: [{ id: 'product', operations: {
    read: () => value, save: input => { value = input; return value; },
  } }] };
  const directory = join(root, 'data');
  if (withAccessPages) {
    const notes = createProduct(directory);
    product.modules.push(...notes.modules);
    product.verificationPage = notes.verificationPage;
    await cp(join(notes.page, 'access'), join(page, 'access'), { recursive: true });
  }
  let server = await serve(product, directory, 0);
  t.after(async () => {
    await server.close();
    await rm(root, { recursive: true, force: true });
  });
  const port = new URL(server.url).port;
  const guests = Object.values(networkInterfaces()).flat()
    .filter(address => !address.internal && !(address.family === 'IPv6' && address.scopeid))
    .map(({ address, family }) => 'http://' + (family === 'IPv6' ? '[' + address + ']' : address) + ':' + port);
  if (!guests.length) {
    t.diagnostic('当前环境只有回环网卡，通过 127.0.0.2 验证访客入口');
    guests.push('http://127.0.0.2:' + port);
  }
  const guest = guests.find(url => /^http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url)) ?? guests[0];
  async function restart() {
    await server.close();
    server = await serve(product, directory, Number(port));
  }
  return { local: server.url, guests, guest, restart, directory };
}

test('拒绝与产品主界面重合的验证目录，并释放资料目录', async t => {
  const root = await mkdtemp(join(tmpdir(), 'noyau-verify-page-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const product = createNotesProduct();
  await assert.rejects(serve({ ...product, verificationPage: product.page }, root, 0), /验证前端目录/);
  await (await serve(product, root, 0)).close();
});

test('默认只开放本机入口，本机前台可以即时开放和关闭所有局域网地址', async t => {
  const { local, guests } = await fixture(t);
  const settings = local + '/api/server/access';
  assert.deepEqual(await (await fetch(settings)).json(), { lan: false, requireKey: true });
  await Promise.all(guests.map(guest => assert.rejects(fetch(guest))));
  const update = await fetch(settings, post({ lan: true }));
  assert.deepEqual(await update.json(), { lan: true, requireKey: true });
  for (const guest of guests) {
    assert.equal((await fetch(guest, { headers: { accept: 'text/html' } })).status, 403);
    assert.equal((await fetch(guest + '/api/modules/product/read', post(null))).status, 403);
    assert.equal((await fetch(guest + '/api/server/access')).status, 403);
  }
  assert.equal((await fetch(settings, post({ lan: false }))).status, 200);
  await Promise.all(guests.map(guest => assert.rejects(fetch(guest))));
  assert.match(await (await fetch(local)).text(), /产品首页/);
});

test('system 与 HTTP API 共用设置、地址、临时 key 与授权', async t => {
  const { local, guest } = await fixture(t);
  const call = (base, name, input = null) => fetch(base + '/api/modules/system/' + name, post(input));
  const result = await (await call(local, 'getAccess')).json();
  assert.deepEqual(result.data, { lan: false, requireKey: true });
  assert.equal(typeof result.version, 'string');
  assert.deepEqual((await (await call(local, 'getAccessUrls')).json()).data, []);
  assert.equal((await call(local, 'setAccess', {})).status, 400);
  await call(local, 'setAccess', { lan: true });
  assert.deepEqual(await (await fetch(local + '/api/server/access')).json(), { lan: true, requireKey: true });
  assert.deepEqual((await (await call(local, 'getAccessUrls')).json()).data, await (await fetch(local + '/api/server/urls')).json());
  const { data: { key } } = await (await call(local, 'issueKey')).json();
  const verified = await fetch(guest + '/api/server/verify', post({ key }));
  const { browserGrant } = await verified.json();
  const restored = await call(guest, 'verifyAccess', { browserGrant });
  assert.equal((await restored.json()).data.verified, true);
  const headers = { ...post(null).headers, cookie: restored.headers.get('set-cookie').split(';')[0] };
  for (const [name, input] of [['getAccess', null], ['setAccess', { lan: false }], ['getAccessUrls', null], ['issueKey', null]]) {
    assert.equal((await fetch(guest + '/api/modules/system/' + name, { ...post(input), headers })).status, 403);
  }
  assert.equal((await fetch(guest + '/api/server/urls', { headers })).status, 403);
  assert.equal((await fetch(guest + '/api/modules/product/read', { ...post(null), headers })).status, 200);
  for (const path of ['/_noyau/access', '/_noyau/verify.js']) {
    assert.equal((await fetch(local + path, { headers: { accept: 'text/html' } })).status, 404);
  }
});

test('从本机前台切换共享，访客验证后重开浏览器仍能保存，重启 Server 后须重新验证', { timeout: 60000 }, async t => {
  const { local, guest, restart, directory } = await fixture(t, true);
  const profile = await mkdtemp(join(tmpdir(), 'noyau-visitor-'));
  const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
  const reopen = () => chromium.launchPersistentContext(profile, { channel: 'chrome', args: ['--no-proxy-server'] });
  let visitor;
  t.after(async () => {
    await visitor?.close();
    await browser.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  });
  const admin = await browser.newPage();
  const [initialUrlsResponse] = await Promise.all([
    admin.waitForResponse(response => response.url() === local + '/api/modules/system/getAccessUrls'),
    admin.goto(local + '/access/index.html'),
  ]);
  assert.equal(initialUrlsResponse.status(), 200);
  await admin.getByLabel('开放局域网访问').check({ timeout: 3000 });
  const apply = async () => {
    const [response] = await Promise.all([
      admin.waitForResponse(response => response.url() === local + '/api/modules/system/setAccess'),
      admin.getByRole('button', { name: '应用设置' }).click(),
    ]);
    assert.equal(response.status(), 200);
    await admin.getByText('设置已生效').waitFor();
  };
  const issue = async () => {
    await admin.getByRole('button', { name: '生成临时 key' }).click();
    const output = admin.getByLabel('本次临时 key').filter({ hasText: /^\d+$/ });
    return output.textContent();
  };
  await apply();
  assert.equal((await fetch(guest + '/access/index.html')).status, 404);
  if (!guest.startsWith('http://127.')) await admin.getByText(guest, { exact: true }).waitFor();
  const key = await issue();
  const denied = await fetch(guest + '/api/modules/transfer/export', post({ tags: ['笔记'] }));
  const schedule = await fetch(guest + '/api/modules/schedule/due', post(null));
  const file = directory + '.noyau-export.jsonl';
  const created = existsSync(file);
  visitor = await reopen();
  const page = await visitor.newPage();
  await page.goto(guest);
  await page.getByLabel('临时 key').fill(key);
  await page.getByRole('button', { name: '验证' }).click();
  await page.getByRole('heading', { name: '产品首页' }).waitFor();
  const accepted = await page.evaluate(async () => {
    const result = await fetch('/api/modules/transfer/export', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tags: ['笔记'] }),
    });
    return result.status;
  });
  check(t, 'lan/export', { export: 403, schedule: 403, created: false, verified: 200, exported: true }, {
    export: denied.status, schedule: schedule.status, created, verified: accepted, exported: existsSync(file),
  });
  await visitor.close();
  visitor = await reopen();
  const saved = await visitor.newPage();
  await saved.goto(guest);
  await saved.getByRole('heading', { name: '产品首页' }).waitFor();
  await saved.goto(local);
  await saved.evaluate(url => {
    const link = document.createElement('a');
    link.href = url;
    link.textContent = '打开已分享的产品';
    document.body.append(link);
  }, guest);
  await saved.getByRole('link', { name: '打开已分享的产品' }).click();
  assert.equal(await saved.getByRole('heading').textContent(), '产品首页');
  // 模拟浏览器让长期闲置的 Cookie 到期，保留该站点的其他数据。
  await visitor.clearCookies();
  await saved.reload();
  await saved.getByRole('heading', { name: '产品首页' }).waitFor({ timeout: 3000 });
  const save = () => saved.evaluate(async () => {
    const r = await fetch('/api/modules/product/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '"访客已保存"' });
    return r.status;
  }).catch(() => 0);
  const beforeRestart = await save();
  assert.equal(beforeRestart, 200);
  assert.equal((await (await fetch(local + '/api/modules/product/read', post(null))).json()).data, '访客已保存');

  await admin.getByLabel('开放局域网访问').uncheck();
  await apply();
  assert.ok([0, 403].includes(await save()));
  await admin.getByLabel('开放局域网访问').check();
  await apply();
  assert.equal(await save(), 200);
  const verify = key => fetch(guest + '/api/server/verify', post({ key }));
  assert.equal((await verify(key)).status, 403);

  const second = await issue();
  await admin.getByLabel('需要临时 key').uncheck();
  await apply();
  assert.equal((await fetch(guest + '/api/modules/product/save', post('免校验保存'))).status, 200);
  assert.equal((await fetch(local + '/api/server/key', post({}))).status, 403);
  await admin.getByLabel('需要临时 key').check();
  await apply();
  assert.equal((await verify(second)).status, 403);
  assert.equal(await save(), 200);
  const third = await issue();
  await restart();
  assert.deepEqual(await (await fetch(local + '/api/server/access')).json(), { lan: false, requireKey: true });
  await fetch(local + '/api/server/access', post({ lan: true }));
  check(t, 'lan/key', { beforeRestart: 200, oldKey: 403, oldSession: 403 }, {
    beforeRestart, oldKey: (await verify(third)).status, oldSession: await save(),
  });
  await saved.reload();
  await saved.getByLabel('临时 key').waitFor();
});

test('临时 key 采用雪花编号，各自在五分钟内可重复验证，已验证浏览器可继续使用', async t => {
  const { local, guest } = await fixture(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 29, 10) });
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  function advance(ms) {
    elapsed += ms;
    t.mock.timers.tick(ms);
  }
  const issue = () => fetch(local + '/api/server/key', post({}));
  const verify = key => fetch(guest + '/api/server/verify', post({ key }));
  assert.equal((await issue()).status, 403);
  await fetch(local + '/api/server/access', post({ lan: true }));
  const { key: a } = await (await issue()).json();
  advance(180000);
  const { key: b } = await (await issue()).json();
  assert.match(a, /^\d+$/);
  assert.notEqual(a, b);
  advance(60000);
  const verified = await verify(a);
  assert.equal(verified.status, 200);
  const cookie = verified.headers.get('set-cookie').split(';')[0];
  assert.equal((await verify(a)).status, 200);
  assert.equal((await verify(b)).status, 200);
  advance(60000);
  assert.equal((await verify(a)).status, 403);
  assert.equal((await verify(b)).status, 200);
  advance(180000);
  assert.equal((await verify(b)).status, 403);
  t.mock.timers.setTime(Date.UTC(2026, 10, 29, 10, 4));
  assert.equal((await verify(a)).status, 403);
  const options = post(null);
  options.headers.cookie = cookie;
  const read = await fetch(guest + '/api/modules/product/read', options);
  assert.equal((await read.json()).data, '产品资料');
  assert.ok(read.headers.get('set-cookie')?.startsWith(cookie + ';'), '活跃浏览器应续期');
  assert.equal((await fetch(guest + '/api/server/key', options)).status, 403);
  assert.equal((await fetch(guest + '/api/server/access', { headers: { cookie } })).status, 403);
});
