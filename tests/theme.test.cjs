const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { serve } = require('../src/packages/server');
const { createThemeModule } = require('../src/packages/theme');

test('注册时拒绝不能原样保存和读回的主题标识', () => {
  for (const id of ['custom-\uD800', '\uDC00']) {
    assert.throws(() => createThemeModule({ themes: ['light', id], defaultTheme: 'light' }), /主题标识/);
  }
});

test('只注册主题的产品使用默认主题，换版移除已保存的选择后使用新版默认主题', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'noyau-theme-'));
  let server;
  t.after(async () => {
    await server?.close();
    await rm(directory, { recursive: true, force: true });
  });
  async function open(themes, defaultTheme) {
    const product = {
      page: join(__dirname, '../src/examples/notes/dist/ui/vue'),
      modules: [createThemeModule({ themes, defaultTheme })],
    };
    server = await serve(product, directory, 0);
  }
  async function call(operation, input = null) {
    return fetch(server.url + '/api/modules/theme/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    });
  }
  await open(['light', 'dark', 'eye-care'], 'light');
  assert.equal((await (await call('current')).json()).data, 'light');
  const endpoint = server.url + '/api/modules/theme/current';
  const first = await (await fetch(endpoint)).json();
  assert.equal(first.data, 'light');
  const update = fetch(endpoint + '?since=' + encodeURIComponent(first.revision)).then(response => response.json());
  assert.equal((await (await call('select', 'eye-care')).json()).data, 'eye-care');
  const saved = await update;
  assert.equal(saved.data, 'eye-care');
  assert.equal((await (await call('select', 'eye-care')).json()).data, 'eye-care');
  assert.equal((await (await fetch(endpoint)).json()).revision, saved.revision);
  assert.equal((await call('select', 'missing')).status, 400);
  assert.equal((await (await call('current')).json()).data, 'eye-care');
  await server.close();
  await open(['light', 'dark'], 'dark');
  assert.equal((await (await call('current')).json()).data, 'dark');
});
