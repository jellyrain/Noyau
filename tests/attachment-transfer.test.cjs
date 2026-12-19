const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { createPhotoProduct } = require('../src/examples/photos/index.cjs');
const { createPhotoTransferProduct } = require('../src/examples/photos/transfer.cjs');
const { createAttachmentsModule } = require('../src/packages/attachments');
const { defineModel, nullable } = require('../src/packages/extension-contract');
const { createTransferModule } = require('../src/packages/transfer');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { openTaskHost } = require('./fixtures/task-host.cjs');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-photo-transfer-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return { root, file: join(root, 'photos.jsonl') };
}

test('只导出选中记录、选中字段引用的原件，跨笔记和列表去重，空引用不带附件', async t => {
  const { root, file } = await fixture(t);
  const Note = defineModel('note', { title: '', photos: [], cover: nullable(''), drafts: [] });
  const tags = row => row.fields.title === '草稿' ? ['私有'] : ['公开'];
  const product = {
    page: createPhotoProduct().page,
    modules: [
      { id: 'notes', models: [Note], operations: {
        save(input, use) { return use(Note).create(input); },
        list(_, use) { return use(Note).get({}, { orderBy: { title: 'asc' } }); },
      } },
      createAttachmentsModule({ 'notes:note': ['photos', 'cover', 'drafts'] }),
      createTransferModule({ product: 'album', file, defaultTags: ['公开'], fields: {
        'notes:note': { title: tags, photos: tags, cover: tags, drafts: ['私有'] },
      } }),
    ],
  };
  const source = await openTaskHost(product, join(root, 'source'));
  const save = content => source.call('attachments', 'save', { content });
  try {
    const shared = await save('c2hhcmVk');
    const hidden = await save('aGlkZGVu');
    const draft = await save('ZHJhZnQ=');
    await source.call('notes', 'save', { title: '一', photos: [shared, shared], cover: null, drafts: [hidden] });
    await source.call('notes', 'save', { title: '二', cover: shared });
    await source.call('notes', 'save', { title: '草稿', cover: draft });
    assert.equal(await source.call('transfer', 'export'), 3);
    const text = await readFile(file, 'utf8');
    assert.equal(text.split('c2hhcmVk').length - 1, 1);
    assert.doesNotMatch(text, /草稿|aGlkZGVu|ZHJhZnQ=/);
    assert.ok(!text.includes(hidden) && !text.includes(draft));
    const target = await openTaskHost(product, join(root, 'target'));
    try {
      assert.equal(await target.call('transfer', 'import'), 3);
      assert.deepEqual(await target.read('notes'), (await source.read('notes')).slice(0, 2).map(row => ({ ...row, drafts: [] })));
      assert.equal(await target.call('attachments', 'read', { ref: shared }), 'c2hhcmVk');
      assert.equal(await target.call('attachments', 'read', { ref: hidden }), null);
      assert.equal(await target.call('attachments', 'read', { ref: draft }), null);
    } finally { await target.close(); }
  } finally { await source.close(); }
});

test('把原件模型单独标记也不能绕过对业务字段的选择导出所有附件', async t => {
  const { root, file } = await fixture(t);
  const product = createPhotoProduct();
  product.modules.push(createTransferModule({ product: 'album', file, defaultTags: ['公开'], fields: {
    'attachments:original': { digest: ['公开'], content: ['公开'] },
  } }));
  const source = await openTaskHost(product, join(root, 'source'));
  try {
    await source.call('attachments', 'save', { content: 'aGlkZGVu' });
    await assert.rejects(source.call('transfer', 'export'), /附件引用字段/);
    await assert.rejects(readFile(file), { code: 'ENOENT' });
  } finally { await source.close(); }
});

test('导出缺少必需原件时保留上次导出的包，未选记录的缺失不影响所选笔记', async t => {
  const { root, file } = await fixture(t);
  const directory = join(root, 'source');
  const legacy = createPhotoProduct();
  legacy.modules = legacy.modules.filter(module => module.id !== 'attachments');
  const before = await openTaskHost(legacy, directory);
  try {
    await before.call('notes', 'save', { title: '草稿一', photo: '0'.repeat(64) });
  } finally { await before.close(); }
  const source = await openTaskHost(createPhotoTransferProduct(file), directory);
  try {
    const photo = await source.call('attachments', 'save', { content: 'dmlzaWJsZQ==' });
    await source.call('notes', 'save', { title: '上午', photo });
    assert.equal(await source.call('transfer', 'export'), 2);
    const saved = await readFile(file);
    await assert.rejects(source.call('transfer', 'export', ['公开', '草稿']), /缺少必需附件/);
    assert.deepEqual(await readFile(file), saved);
  } finally { await source.close(); }
});

test('替换时拒绝缺失、损坏或未被引用的附件，原资料及原图仍可读', async t => {
  const { root, file } = await fixture(t);
  const source = await openTaskHost(createPhotoTransferProduct(file), join(root, 'source'));
  try {
    const photo = await source.call('attachments', 'save', { content: 'bmV3' });
    await source.call('notes', 'save', { title: '新资料', photo });
    await source.call('transfer', 'export');
  } finally { await source.close(); }

  const [header, note, original] = (await readFile(file, 'utf8')).trimEnd().split('\n');
  const directory = join(root, 'target');
  const target = await openTaskHost(createPhotoTransferProduct(file), directory);
  try {
    const photo = await target.call('attachments', 'save', { content: 'b2xk' });
    await target.call('notes', 'save', { title: '原资料', photo });
    const saved = await target.read('notes');
    for (const [records, error] of [
      [[note], /缺少必需附件/],
      [[note, original.replace('bmV3', 'YmFk')], /附件内容校验失败/],
      [[original], /未引用的附件/],
    ]) {
      const body = [header, ...records].join('\n') + '\n';
      const sha256 = createHash('sha256').update(body).digest('hex');
      await writeFile(file, body + JSON.stringify({ count: records.length, sha256 }) + '\n');
      await assert.rejects(target.call('transfer', 'import', { replace: true }), error);
      assert.deepEqual(await target.read('notes'), saved);
      assert.equal(await target.call('attachments', 'read', { ref: photo }), 'b2xk');
    }
  } finally { await target.close(); }
});

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const gif = 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

for (const [from, to, content, direction] of [
  [electron, process.execPath, png, '桌面 App 导出，独立 Server 离线恢复'],
  [process.execPath, electron, gif, '独立 Server 导出，桌面 App 离线恢复'],
]) {
  for (const passphrase of ['', '离线相册']) {
    test(direction + (passphrase ? '加密包' : '普通包') + '，两条笔记都能打开同一张原图', async t => {
      const { root, file } = await fixture(t);
      const exported = await runHostFixture(from, 'photo-host.cjs', [join(root, 'source'), content, file, passphrase]);
      assert.equal(exported.count, 3);
      assert.equal((await readFile(file)).includes(content), !passphrase);
      const imported = await runHostFixture(to, 'photo-host.cjs', [join(root, 'target'), '', file, passphrase]);
      assert.equal(imported.count, 3);
      assert.deepEqual(imported.notes, exported.notes);
      assert.deepEqual(imported.notes, ['上午', '下午'].map(title => ({
        title, source: 'https://offline.invalid/photo.png', photo: exported.notes[0].photo, original: content, content,
      })));
      assert.deepEqual((to === electron ? imported : exported).widths, [1, 1]);
    });
  }
}

for (const version of [1, 2]) {
  test(`从 v1 恢复到 v${version}，整份替换中强退后桌面接管，笔记与原图一起保留或一起更换`,
    t => interruptedRestore(t, version));
}

async function interruptedRestore(t, version) {
  const { root, file } = await fixture(t);
  const next = await runHostFixture(process.execPath, 'photo-host.cjs', [join(root, 'source'), gif, file]);
  if (version === 2) next.notes.forEach(note => { note.title += '的照片'; });
  const source = await openTaskHost(createPhotoTransferProduct(file), join(root, 'source'));
  try {
    const photo = await source.call('attachments', 'save', { content: png });
    await source.call('notes', 'save', { title: '草稿', photo });
    assert.equal(await source.call('transfer', 'export', ['公开']), 3);
  } finally { await source.close(); }
  for (const phase of ['整理记录', '移除旧资料']) {
    const directory = join(root, phase);
    const old = await openTaskHost(createPhotoTransferProduct(file), directory);
    const previous = { notes: [] };
    try {
      const photo = await old.call('attachments', 'save', { content: png });
      await old.call('notes', 'save', { title: '旧笔记', photo });
      previous.notes.push({ title: '旧笔记', photo, source: '', content: png, original: png });
    } finally { await old.close(); }
    await writeFile(join(directory, 'old.txt'), '原资料');
    assert.deepEqual(await runHostFixture(process.execPath, 'interrupt-photo-restore.cjs', [directory, file, phase, String(version)], true), { phase });
    const restored = await runHostFixture(electron, 'photo-host.cjs', [directory]);
    const [expected, removed] = phase === '整理记录' ? [previous, next] : [next, previous];
    assert.deepEqual(restored.notes, expected.notes);
    assert.deepEqual(restored.widths, expected.notes.map(() => 1));
    const reopened = await openTaskHost(createPhotoTransferProduct(file), directory);
    try {
      assert.equal(await reopened.call('attachments', 'read', { ref: removed.notes[0].photo }), null);
    } finally { await reopened.close(); }
  }
}
