const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { serve } = require('../src/packages/server');
const { DataDirectoryInUseError, openProduct } = require('../src/packages/core');

test('从资料目录内的页面资源读取文件期间，关闭会话仍保留资料目录使用权', async t => {
  const directory = fs.mkdtempSync(join(tmpdir(), 'noyau-page-drain-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const page = join(directory, 'public');
  fs.mkdirSync(page);
  fs.writeFileSync(join(page, 'index.html'), '<!doctype html>');
  fs.writeFileSync(join(page, 'theme.css'), 'body {}');
  const product = { page, modules: [] };
  const session = openProduct(product, directory);
  const reading = session.handle(new Request('http://product/theme.css'));
  const closing = session.close();
  try {
    assert.throws(() => {
      openProduct(product, directory).close();
    }, DataDirectoryInUseError);
  } finally {
    await closing;
    await reading;
  }
  assert.equal(await (await reading).text(), 'body {}');
  openProduct(product, directory).close();
});

test('构建目录提供静态资源和前端导航，业务地址独立分发', async t => {
  const root = fs.mkdtempSync(join(tmpdir(), 'noyau-pages-'));
  const page = join(root, 'public');
  const directory = join(root, 'data');
  fs.mkdirSync(page);
  fs.writeFileSync(join(page, 'index.html'), '<h1>首页</h1>');
  fs.writeFileSync(join(page, '编辑器.mjs'), 'export default 42');
  let server;
  t.after(async () => {
    if (server) await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const extension = { id: '@example/labels', operations: { read: () => '扩展已加载' } };
  assert.throws(() => openProduct({ page, modules: [] }, page), /资料目录/);
  server = await serve({ page, modules: [extension] }, directory, 0);
  const get = (path, options) => fetch(server.url + path, options);
  const script = await get('/编辑器.mjs?v=42');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
  assert.equal(await script.text(), 'export default 42');
  const navigation = { headers: { accept: 'text/html' } };
  assert.equal(await (await get('/notes/first', navigation)).text(), '<h1>首页</h1>');
  assert.equal((await get('/missing.js', navigation)).status, 404);
  assert.equal((await get('/api/missing', navigation)).status, 404);
  const response = await get('/api/modules/%40example%2Flabels/read', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null',
  });
  assert.equal((await response.json()).data, '扩展已加载');
});
