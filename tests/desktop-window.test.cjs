const assert = require('node:assert/strict');
const { mkdir, mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { openTaskHost } = require('./fixtures/task-host.cjs');
const { trayProduct } = require('./fixtures/tray-product.cjs');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-window-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const directory = join(root, '资料');
  const page = join(root, 'page');
  await mkdir(page);
  await mkdir(join(root, 'runtime'));
  await writeFile(join(page, 'index.html'), `<!doctype html><title>笔记</title>
    <button id="minimize">最小化</button>
    <button id="maximize">最大化</button>
    <button id="restore">还原</button>
    <button id="close">关闭</button>
    <script>
      if (window.noyauWindow) {
        for (const button of document.querySelectorAll('button')) {
          button.onclick = () => window.noyauWindow[button.id]()
        }
      }
    </script>`);
  const server = await openTaskHost(trayProduct(page), directory);
  try {
    await server.call('notes', 'save', { text: '来自独立 Server' });
  } finally { await server.close(); }
  return mode => runHostFixture(electron, 'desktop-window.cjs', [directory, page, mode]);
}

test('同一产品用默认窗口和自定义窗口读回独立 Server 保存的笔记', async t => {
  const run = await fixture(t);
  const original = await run('default');
  assert.deepEqual(original.size, [840, 680]);
  if (process.platform === 'win32') assert.ok(original.content[1] < original.size[1]);
  assert.equal(original.controls, 'undefined');
  assert.equal(original.text, '来自独立 Server');

  const custom = await run('appearance');
  t.diagnostic(JSON.stringify({ original, custom }));
  assert.deepEqual(custom.size, [760, 540]);
  assert.deepEqual(custom.minimum, [480, 320]);
  assert.deepEqual(custom.content, custom.size);
  assert.deepEqual(custom.viewport, custom.size);
  if (process.platform === 'win32') assert.equal(custom.icon, 'FF35AB4F');
  assert.equal(custom.background, '#253648');
  assert.equal(custom.controls, 'undefined');
  assert.equal(custom.text, original.text);
});

test('自定义标题栏可以最小化、最大化、还原并关闭窗口，启用后台驻留时只隐藏窗口', async t => {
  const run = await fixture(t);
  for (const mode of ['controls', 'tray']) {
    const result = await run(mode);
    t.diagnostic(JSON.stringify(result));
    assert.equal(result.controls, 'object');
    assert.deepEqual(result.content, result.size);
    if (process.platform === 'win32') {
      assert.equal(result.minimized, true);
      assert.equal(result.maximized, true);
      assert.deepEqual(result.restored, [760, 540]);
    }
    assert.equal(result.closed, mode === 'controls');
    assert.equal(result.visible, false);
  }
});

test('窗口控制只提供给产品主页面，页面保持隔离且不能直接发送任意命令', async t => {
  const run = await fixture(t);
  const result = await run('foreign');
  assert.equal(result.controls, 'object');
  assert.deepEqual(result.globals, ['undefined', 'undefined', 'undefined']);
  assert.equal(result.nested, 'undefined');
  assert.equal(result.external, 'undefined');
});
