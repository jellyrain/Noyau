const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { openProduct } = require('../src/packages/core');
const { serve } = require('../src/packages/server');
const { defineModel, nullable } = require('../src/packages/extension-contract');
const { attachmentUrl, createAttachmentsModule } = require('../src/packages/attachments');
const { createPhotoProduct } = require('../src/examples/photos/index.cjs');
const { request } = require('./fixtures/task-host.cjs');

const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const source = 'https://offline.invalid/photo.png';

async function dataDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'noyau-photos-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  return directory;
}

test('桌面 App 和独立 Server 轮流保存笔记，离线读回每张原图，多条笔记可共用同一附件', async t => {
  const directory = await dataDirectory(t);
  const run = async (host, content) => {
    const result = await runHostFixture(host, 'photo-host.cjs', [directory, content ?? '']);
    if (host === electron) assert.deepEqual(result.widths, result.notes.map(() => 1));
    return result.notes;
  };
  const serverImage = 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  const desktop = await run(electron, image);
  assert.equal(desktop.length, 2);
  const ref = desktop[0].photo;
  assert.match(ref, /^[0-9a-f]{64}$/);
  assert.deepEqual(desktop, ['上午', '下午'].map(title => ({ title, source, photo: ref, original: image, content: image })));
  const server = await run(process.execPath, serverImage);
  assert.equal(server.length, 4);
  assert.deepEqual(server.filter(note => note.photo === ref), desktop);
  assert.deepEqual(server.filter(note => note.photo !== ref).map(note => note.original), [serverImage, serverImage]);
  assert.deepEqual(await run(electron), server);
});

const missing = '0'.repeat(64);

test('保存时校验必需附件，列表漏一张则撤销整个操作，可空引用允许显式留空', async t => {
  const product = createPhotoProduct();
  const Album = defineModel('album', { name: '', cover: nullable(''), photos: [] }, { unique: [['name']] });
  product.modules = [{
    id: 'albums', models: [Album], operations: {
      save(input, use) { return use(Album).upsert(['name'], input).record; },
      replace(input, use) { return use(Album).update({}, input); },
      saveMore(input, use) { return use(Album).batch(input); },
      list(_, use) { return use(Album).get({}); },
    },
  }, createAttachmentsModule({ 'albums:album': ['cover', 'photos'] })];
  const server = await serve(product, await dataDirectory(t), 0);
  try {
    const call = (...args) => request(args, server.url);
    const ref = await call('attachments', 'save', { content: image });
    const saved = await call('albums', 'save', { name: '旅行', cover: null, photos: [ref, ref] });
    await assert.rejects(call('albums', 'replace', { photos: [ref, missing] }), /缺少.*附件/);
    await assert.rejects(call('albums', 'save', { name: '旅行', cover: missing }), /缺少.*附件/);
    await assert.rejects(call('albums', 'saveMore', [
      { operation: 'create', fields: { name: '春', cover: ref } },
      { operation: 'insertIgnore', key: ['name'], fields: { name: '夏', cover: '../other' } },
    ]), /附件/);
    assert.deepEqual(await call('albums'), [saved]);
  } finally { await server.close(); }
});

test('迁移中断或校验发现引用失效后回到保护点，两端都能从原资料读回相同笔记与附件', async t => {
  const directory = await dataDirectory(t);
  const before = await runHostFixture(process.execPath, 'photo-host.cjs', [directory, image]);
  const Note = defineModel('note', { title: '', photo: '', source: '' });
  for (const [fault, reason] of [['中断', /迁移异常.*已恢复.*v1/], ['引用失效', /缺少必需附件.*已恢复.*v1/]]) {
    const migration = { version: 3, steps: {
      1(_, use) { use('notes', Note).update({}, { title: '已修改', photo: missing }); },
      2() { if (fault === '中断') throw new Error('迁移异常'); },
    }, validate() {} };
    assert.throws(() => openProduct({ ...createPhotoProduct(), migration }, directory, { retryMigration: true }).close(), reason);
    for (const host of [electron, process.execPath]) {
      assert.deepEqual((await runHostFixture(host, 'photo-host.cjs', [directory])).notes, before.notes);
    }
  }
});

test('整份替换缺少必要附件会被拒绝，原笔记和资源地址仍可用', async t => {
  const product = createPhotoProduct();
  product.modules.push({
    id: 'recovery', snapshotModels: ['notes:note'], operations: {
      replace(_, _use, snapshot) {
        const [record] = snapshot.read('notes:note');
        snapshot.replaceAll()(record);
      },
    },
  });
  const server = await serve(product, await dataDirectory(t), 0);
  try {
    const call = (...args) => request(args, server.url);
    const photo = await call('attachments', 'save', { content: image });
    const saved = await call('notes', 'save', { title: '晨光', source, photo });
    await assert.rejects(call('recovery', 'replace'), /缺少必需附件/);
    const url = attachmentUrl(photo);
    assert.deepEqual(await call('notes'), [{ ...saved, url }]);
    const response = await fetch(server.url + url);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(image, 'base64'));
  } finally { await server.close(); }
});

test('附件资源限定当前资料目录，局域网访客需验证且仍须有读取权限', async t => {
  const directory = await dataDirectory(t);
  const product = createPhotoProduct();
  const post = input => ({
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  const content = Buffer.from('<script>document.write(1)</script>').toString('base64');
  let url;
  for (const localOnly of [false, true]) {
    if (localOnly) {
      product.modules.find(item => item.id === 'attachments').management = ['read'];
      product.managementAccess = { attachments: { read: 'local' } };
    }
    const server = await serve(product, directory, 0);
    try {
      const ref = await request(['attachments', 'save', { content }], server.url);
      url = attachmentUrl(ref);
      const local = await fetch(server.url + url);
      assert.equal(local.headers.get('content-type'), 'application/octet-stream');
      assert.equal(local.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(local.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.match(local.headers.get('content-security-policy'), /sandbox/);
      assert.deepEqual(Buffer.from(await local.arrayBuffer()), Buffer.from(content, 'base64'));
      assert.equal((await fetch(server.url + url, { headers: { origin: 'https://other.invalid' } })).status, 403);
      await request(['system', 'setAccess', { lan: true }], server.url);
      const addresses = await request(['system', 'getAccessUrls'], server.url);
      const lan = addresses.find(value => /^http:\/\/\d/.test(value)) ?? addresses[0] ?? server.url.replace('127.0.0.1', '127.0.0.2');
      assert.equal((await fetch(lan + url)).status, 403);
      const { key } = await request(['system', 'issueKey'], server.url);
      const response = await fetch(lan + '/api/server/verify', post({ key }));
      assert.equal(response.status, 200);
      const cookie = response.headers.get('set-cookie').split(';')[0];
      const expected = localOnly ? 403 : 200;
      const headers = { cookie };
      const resource = await fetch(lan + url, { headers });
      assert.equal(resource.status, expected);
      if (!localOnly) assert.deepEqual(Buffer.from(await resource.arrayBuffer()), Buffer.from(content, 'base64'));
      assert.equal((await fetch(lan + url, { headers, method: 'HEAD' })).status, expected);
      const read = post({ ref });
      read.headers.cookie = cookie;
      assert.equal((await fetch(lan + '/api/modules/attachments/read', read)).status, expected);
    } finally { await server.close(); }
  }
  for (const [entry, dir] of [[createPhotoProduct(), await dataDirectory(t)], [{ page: product.page, modules: [] }, directory]]) {
    const session = openProduct(entry, dir);
    try {
      assert.equal((await session.handle(new Request('noyau://product' + url))).status, 404);
    } finally { await session.close(); }
  }
});

test('未接入扩展的旧笔记示例仍能按原接口读写内嵌附件', async t => {
  const { createNotesProduct } = require('../src/examples/notes');
  const directory = await dataDirectory(t);
  const server = await serve(createNotesProduct('vue', directory), directory, 0);
  try {
    const input = { title: '旧笔记', attachments: [image] };
    const saved = await request(['notes', 'create', input], server.url);
    assert.deepEqual(saved.attachments, input.attachments);
    assert.deepEqual(await request(['notes', 'get', {}], server.url), [saved]);
    assert.equal((await fetch(server.url + attachmentUrl(missing))).status, 404);
  } finally { await server.close(); }
});

test('独立 Server 的相册页面可选图保存，刷新后重新加载已保存的原图', async t => {
  const { chromium } = require('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const server = await serve(createPhotoProduct(), await dataDirectory(t), 0);
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(server.url);
    await page.getByLabel('笔记标题').fill('清晨');
    await page.getByLabel('原图').setInputFiles({
      name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
    });
    await page.getByRole('button', { name: '保存笔记' }).click();
    const picture = page.getByRole('img', { name: '清晨' });
    await picture.waitFor();
    await page.reload();
    assert.equal(await picture.evaluate(async img => {
      await img.decode();
      return img.naturalWidth;
    }), 1);
  } finally { await server.close(); }
});
