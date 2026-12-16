const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');
const { serve } = require('../src/packages/server');
const { createPhotoTransferProduct } = require('../src/examples/photos/transfer.cjs');
const { withPhotoCache } = require('../src/examples/photos/cache.cjs');
const { request } = require('./fixtures/task-host.cjs');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');

test('独立 Server 上清理两条笔记共用的缩略图，桌面 App 接管或导入后均能从离线原图重建', async t => {
  const root = await mkdtemp(join(tmpdir(), 'noyau-thumbnails-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const directory = join(root, 'source');
  const file = join(root, 'photos.export');
  const server = await serve(withPhotoCache(createPhotoTransferProduct(file)), directory, 0);
  let content;
  try {
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const call = (...args) => request(args, server.url);
    content = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = 120;
      canvas.getContext('2d').fillRect(0, 0, 120, 60);
      return canvas.toDataURL().split(',')[1];
    });
    const photo = await call('attachments', 'save', { content });
    for (const title of ['上午', '下午']) {
      await call('notes', 'save', { title, photo, source: 'https://offline.invalid/photo.png' });
    }
    await page.goto(server.url);
    const click = name => page.getByRole('button', { name }).click();
    const widths = () => page.locator('article img').evaluateAll(images => Promise.all(images.map(async image => {
      await image.decode();
      return image.naturalWidth;
    })));
    await click('显示预览图');
    await page.getByText(/预览图 1 份/).waitFor();
    assert.deepEqual(await widths(), [240, 240]);
    await click('显示缩略图');
    await page.getByText(/缩略图 1 份/).waitFor();
    assert.deepEqual(await widths(), [96, 96]);
    await click('清理缩略图');
    await page.getByText(/缩略图 0 份/).waitFor();
    assert.deepEqual(await widths(), [96, 96]);
    assert.deepEqual((await call('cache', 'stats')).categories.map(row => row.files), [0, 1]);
    await page.getByLabel('缓存容量').fill('0');
    await click('应用容量');
    await page.getByText(/预览图 0 份/).waitFor();
    await page.getByLabel('缓存容量').fill('1048576');
    await click('应用容量');
    await page.getByText(/上限 1048576 字节/).waitFor();
    assert.equal(await call('attachments', 'read', { ref: photo }), content);
    assert.equal(await call('transfer', 'export'), 3);
    await page.close();
  } finally { await server.close(); }
  const result = await runHostFixture(electron, 'photo-cache-host.cjs', [directory, '']);
  assert.deepEqual(result, { capacity: 1048576, files: [1, 0], widths: [96, 96], original: content });
  const imported = await runHostFixture(electron, 'photo-cache-host.cjs', [join(root, 'target'), file]);
  assert.deepEqual(imported, { ...result, capacity: null });
});
