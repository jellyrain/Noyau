const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct, defineModel, createTransferModule, createNotesProduct } = require('./fixtures/transfer-product.cjs');

function fixture(t, addressTags = ['设置'], options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-transfer-'));
  const file = join(root, 'product.jsonl');
  const Setting = defineModel('setting', { address: '', key: '', privateKey: '', progress: 0, memo: '' });
  const settings = { id: 'settings', models: [Setting], operations: {
    save(input, use) { return use(Setting).create(input); },
    read(_, use) { return use(Setting).get({}); },
  } };
  const transfer = createTransferModule({ product: 'example', file, defaultTags: ['设置'], fields: {
    'settings:setting': { address: addressTags, key: ['设置', '凭据'], privateKey: ['凭据'], progress: ['进度'] },
  }, ...options });
  const sessions = [];
  t.after(async () => {
    for (const session of sessions) await session.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function open(name, modules = [settings, transfer], page = join(__dirname, '../src/examples/notes/dist/ui/vue'), managementAccess = { transfer: { import: 'local' } }) {
    const session = openProduct({ page, modules, managementAccess }, join(root, name));
    sessions.push(session);
    return async (module, operation, input = null, entry = 'local') => {
      const response = await session.handle(new Request('http://product/api/modules/' + module + '/' + operation, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
      }), entry);
      if (!response.ok) throw Object.assign(new Error(await response.text()), {
        status: response.status, outcome: response.headers.get('noyau-operation-outcome'),
      });
      return (await response.json()).data;
    };
  }
  return { root, file, open, closeLast: () => sessions.pop().close() };
}

test('按记录筛选标记时列出各组业务唯一键遗漏的字段，补齐后只恢复所选内容和原引用', async t => {
  const { file, open } = fixture(t);
  const Season = defineModel('season', { work: '', season: 0, slug: '', memo: '' }, {
    unique: [['work', 'season'], ['slug']],
  });
  const series = { id: 'series', models: [Season], operations: {
    save(input, use) { return use(Season).create(input); },
    list(_, use) { return use(Season).get({}, { orderBy: { season: 'asc' } }); },
  } };
  const transfer = createTransferModule({
    file, product: 'series', defaultTags: ['目录'], fields: {
      'series:season': {
        work: ['目录'],
        season: row => row.fields.season === 1 ? ['编号'] : ['目录'],
        slug: row => row.fields.season === 2 ? ['编号'] : ['目录'],
        memo: ['私有'],
      },
    },
  });
  const source = open('source', [series, transfer]);
  const first = await source('series', 'save', { work: '星空', season: 1, slug: '星空一', memo: '保密' });
  const second = await source('series', 'save', { work: '星空', season: 2, slug: '星空二', memo: '保密' });
  assert.equal(await source('transfer', 'export', ['无关']), 0);
  const before = readFileSync(file);
  await assert.rejects(source('transfer', 'export'), error => {
    assert.equal(error.status, 400);
    assert.match(error.message, /series:season\.season/);
    assert.match(error.message, /series:season\.slug/);
    assert.doesNotMatch(error.message, /星空|保密/);
    return true;
  });
  assert.deepEqual(readFileSync(file), before);
  assert.equal(await source('transfer', 'export', ['目录', '编号']), 2);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /保密|memo/);
  const target = open('target', [series, transfer]);
  assert.equal(await target('transfer', 'import'), 2);
  assert.deepEqual(await target('series', 'list'), [{ ...first, memo: '' }, { ...second, memo: '' }]);
});

test('历史包的重复业务唯一键属于资料错误，整份替换也保留原目录', async t => {
  const { file, open, closeLast } = fixture(t);
  const source = open('source');
  for (const progress of [1, 2]) await source('settings', 'save', { address: '同一地址', progress });
  assert.equal(await source('transfer', 'export', ['设置', '进度']), 2);
  const legacy = open('legacy');
  assert.equal(await legacy('transfer', 'import'), 2);
  assert.equal((await legacy('settings', 'read')).length, 2);

  const Setting = defineModel('setting', { address: '', key: '', progress: 0 }, { unique: [['address']] });
  const settings = { id: 'settings', models: [Setting], operations: {
    save(input, use) { return use(Setting).create(input); },
    read(_, use) { return use(Setting).get({}); },
  } };
  const transfer = createTransferModule({
    product: 'example', file, defaultTags: ['设置'],
    fields: { 'settings:setting': { address: ['设置'], key: ['设置'], progress: ['进度'] } },
  });
  const target = open('target', [settings, transfer]);
  const invalid = { status: 400, outcome: 'rejected', message: /业务唯一键冲突.*settings:setting/ };
  await assert.rejects(target('transfer', 'import'), invalid);
  assert.deepEqual(await target('settings', 'read'), []);
  const original = await target('settings', 'save', { address: '保留的地址' });
  await assert.rejects(target('transfer', 'import'), { status: 409 });
  await assert.rejects(target('transfer', 'import', { replace: true }), invalid);
  assert.deepEqual(await target('settings', 'read'), [original]);
  await closeLast();
  const reopened = open('target', [settings, transfer]);
  assert.deepEqual(await reopened('settings', 'read'), [original]);
});

test('多季资料导入保留嵌套 JSON、空值和原字符串数组，未导出的集数使用默认值', async t => {
  const { file, open } = fixture(t);
  const product = require('../src/examples/series/product.cjs');
  const transfer = createTransferModule({
    file, product: 'series', defaultTags: ['剧集'], fields: {
      'series:season': {
        season: ['剧集'], details: ['剧集'], tags: ['剧集'],
        episodes: row => row.fields.season === 3 ? ['进度'] : ['剧集'],
      },
    },
  });
  const modules = [...product.modules, transfer];
  const source = open('source', modules, product.page);
  const original = await source('series', 'seed');
  assert.deepEqual(original.map(row => row.tags), [['已看', '收藏', '已看'], [], []]);
  assert.equal(await source('transfer', 'export'), 3);
  const target = open('target', modules, product.page);
  assert.equal(await target('transfer', 'import'), 3);
  assert.deepEqual(await target('series', 'list'), [original[0], original[1], { ...original[2], episodes: 1 }]);
  assert.deepEqual(await target('series', 'list', { tags: { contains: '收藏' } }), [original[0]]);
  assert.deepEqual(await target('series', 'list', { tags: ['已看', '已看', '收藏'] }), []);
  assert.equal(await source('transfer', 'export', ['剧集', '进度']), 3);
  assert.equal(await target('transfer', 'import', { replace: true }), 3);
  assert.deepEqual(await target('series', 'list'), original);
  assert.deepEqual(await target('series', 'list', { tags: [] }), original.slice(1));
});

test('接管保留待办进度，备份恢复在发布前将导入的待办转为历史', async t => {
  const { file, open, closeLast } = fixture(t);
  const Work = defineModel('work', { status: 'pending' });
  const work = {
    id: 'queue', models: [Work],
    operations: {
      add(_, use) { return use(Work).create({}); },
      list(_, use) { return use(Work).get({}); },
    },
    afterRestore(use) {
      use(Work).update({ status: 'pending' }, { status: 'skipped' });
    },
  };
  const transfer = createTransferModule({
    file, product: 'example', defaultTags: ['历史'], fields: { 'queue:work': { status: ['历史'] } },
  });
  const modules = [work, transfer];
  const source = open('source', modules);
  const original = await source('queue', 'add');
  await source('transfer', 'export');
  await closeLast();
  const takeover = open('source', modules);
  assert.deepEqual(await takeover('queue', 'list'), [original]);
  const target = open('target', modules);
  await target('transfer', 'import');
  const history = [{ ...original, status: 'skipped' }];
  assert.deepEqual(await target('queue', 'list'), history);
  await target('queue', 'add');
  await target('transfer', 'import', { replace: true });
  assert.deepEqual(await target('queue', 'list'), history);
});

test('并发保存标题和附件时导出，空目录读回同一版笔记与设置，排队发送和任务进度留在源端', async t => {
  const { root, open } = fixture(t);
  const { modules } = createNotesProduct('vue', join(root, 'source'));
  const [notes, ...otherModules] = modules;
  const halfway = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const source = open('source', [{ ...notes, operations: { ...notes.operations, async replace(target, use) {
    notes.operations.save({ target, changes: { title: '新标题' } }, use);
    halfway.resolve();
    await resume.promise;
    return notes.operations.save({ target, changes: { attachments: ['AIE='] } }, use);
  } } }, ...otherModules]);
  const note = await source('notes', 'save', { target: null, changes: { title: '旧标题', attachments: ['AP8='] } });
  await source('delivery', 'save', { address: '渠道地址', channelKey: '示例值', queued: ['待发'], progress: 7 });
  const saving = source('notes', 'replace', note);
  await halfway.promise;
  const exporting = source('transfer', 'export', { passphrase: '笔记交接' });
  resume.resolve();
  await Promise.all([saving, exporting]);
  const target = open('target', modules);
  await target('transfer', 'import', { passphrase: '笔记交接' });
  const [copy] = await target('notes', 'get', { $ref: note.$ref });
  assert.ok(['旧标题', '新标题'].includes(copy.title));
  assert.deepEqual([...Buffer.from(copy.attachments[0], 'base64')], copy.title === '旧标题' ? [0, 255] : [0, 129]);
  const settings = await target('delivery', 'read');
  assert.equal(settings.address, '渠道地址');
  assert.equal(settings.channelKey, '示例值');
  assert.deepEqual(settings.queued, []);
  assert.equal(settings.progress, 0);
  assert.deepEqual((await source('delivery', 'read')).queued, ['待发']);
});

test('产品可为个别记录的内容打标，只有命中标记的对象进入包', async t => {
  const { open } = fixture(t, row => row.fields.memo === '可移交' ? ['移交'] : []);
  const source = open('source');
  await source('settings', 'save', { address: '可移交的地址', memo: '可移交' });
  await source('settings', 'save', { address: '本机地址' });
  await source('transfer', 'export', ['移交']);
  const target = open('target');
  await target('transfer', 'import');
  assert.deepEqual((await target('settings', 'read')).map(row => row.address), ['可移交的地址']);
});

test('强制加密的标记要求口令，持有原资料可换口令导出并读回', async t => {
  const { open, file } = fixture(t, ['设置'], { requireEncryption: tags => tags.includes('设置') });
  const source = open('source');
  const saved = await source('settings', 'save', { address: '只放入密文的渠道地址' });
  await assert.rejects(source('transfer', 'export'), /口令/);
  const target = open('target');
  const old = await target('settings', 'save', { address: '旧目录' });
  for (const passphrase of ['第一次的口令', '换一条新口令']) {
    await source('transfer', 'export', { passphrase });
    const bytes = readFileSync(file);
    assert.ok(!bytes.includes(Buffer.from(saved.address)));
    assert.ok(!bytes.includes(Buffer.from(passphrase)));
    await assert.rejects(target('transfer', 'import', { passphrase: '错误的口令', replace: true }), /口令/);
    assert.deepEqual(await target('settings', 'read'), [old]);
  }
  const bytes = readFileSync(file);
  const damaged = Buffer.from(bytes);
  damaged[damaged.length - 1] ^= 1;
  writeFileSync(file, damaged);
  await assert.rejects(target('transfer', 'import', { passphrase: '换一条新口令', replace: true }), /损坏/);
  assert.deepEqual(await target('settings', 'read'), [old]);
  writeFileSync(file, bytes);
  await target('transfer', 'import', { passphrase: '换一条新口令', replace: true });
  assert.deepEqual(await target('settings', 'read'), [saved]);
});

test('从旧格式的明文导出包读回原始引用和字段', async t => {
  const { open, file } = fixture(t);
  const ref = 'settings:setting/53a12075-3d42-4788-9479-c57802ecad13';
  writeFileSync(file, [
    '{"format":1,"product":"example"}',
    JSON.stringify({ model: 'settings:setting', ref, fields: { address: '旧版渠道' } }),
    '{"count":1}',
    '',
  ].join('\n'));
  const target = open('target');
  assert.equal(await target('transfer', 'import'), 1);
  assert.deepEqual(await target('settings', 'read'), [{ $ref: ref, address: '旧版渠道', key: '', privateKey: '', progress: 0, memo: '' }]);
  writeFileSync(file, readFileSync(file, 'utf8').replace('旧版渠道', '损坏渠道'));
  await assert.rejects(target('transfer', 'import', { replace: true }), /旧格式/);
  assert.equal((await target('settings', 'read'))[0].address, '旧版渠道');
});

test('按默认或多个导出标记收录字段，双标字段只收一次，无标记字段跳过', async t => {
  const { file, open } = fixture(t);
  const source = open('source');
  const saved = await source('settings', 'save', { address: 'channel', key: 'shared', privateKey: 'secret', progress: 7, memo: 'local' });
  for (const [index, tags] of [null, ['设置', '凭据'], ['凭据'], []].entries()) {
    await source('transfer', 'export', tags);
    const contents = readFileSync(file, 'utf8');
    assert.equal(contents.split('"shared"').length - 1, tags?.length === 0 ? 0 : 1);
    assert.ok(!contents.includes('"local"'));
    assert.ok(!contents.includes('"progress"'));
    const target = open('target-' + index);
    await target('transfer', 'import');
    const expected = tags?.length === 0 ? [] : [{
      ...saved, address: tags?.length === 1 ? '' : 'channel', privateKey: tags ? 'secret' : '', progress: 0, memo: '',
    }];
    assert.deepEqual(await target('settings', 'read'), expected);
  }
});

test('导出进程在替换文件前被强制终止，既有包仍能导入并读回原附件', async t => {
  const f = fixture(t);
  const directory = join(f.root, 'source');
  const { modules } = createNotesProduct('vue', directory);
  const source = f.open('source', modules);
  const note = await source('notes', 'save', { target: null, changes: { title: '已导出', attachments: ['AP8='] } });
  await source('transfer', 'export', ['笔记']);
  await source('notes', 'save', { target: note, changes: { title: '新版', attachments: ['Ag=='] } });
  await f.closeLast();
  const child = fork(join(__dirname, 'fixtures/interrupted-export.cjs'), [directory]);
  const exited = once(child, 'exit');
  try {
    const [message] = await once(child, 'message', { signal: AbortSignal.timeout(10000) });
    assert.equal(message, '准备替换导出包');
  } finally {
    child.kill('SIGKILL');
    await exited;
  }
  const target = f.open('target', modules);
  await target('transfer', 'import');
  assert.deepEqual(await target('notes', 'get', {}), [note]);
});

test('已有资料时拒绝导入，包内后续记录无效时整次导入回滚', async t => {
  const { open, file, root } = fixture(t);
  const source = open('source');
  const saved = await source('settings', 'save', { address: '原设置' });
  await source('transfer', 'export');
  await assert.rejects(source('transfer', 'import'), /空资料目录/);
  assert.deepEqual(await source('settings', 'read'), [saved]);
  const target = open('target');
  const [header, record] = readFileSync(file, 'utf8').trimEnd().split('\n');
  const invalid = { ...JSON.parse(record), ref: 'settings:setting/无效引用' };
  writeFileSync(file, [header, record, JSON.stringify(invalid), '{"count":2}'].join('\n'));
  await assert.rejects(target('transfer', 'import'), /对象引用/);
  assert.deepEqual(await target('settings', 'read'), []);
  await source('transfer', 'export');
  writeFileSync(join(root, 'target', '已有附件'), '原文');
  await assert.rejects(target('transfer', 'import'), /空资料目录/);
});

test('跨多页导出后，缺少结束记录的包整体回滚，完整包可在同一目标重试', async t => {
  const { open, file } = fixture(t);
  const source = open('source');
  const expected = [];
  for (let i = 0; i < 35; i++) {
    const address = '设置\n' + i + '😀'.repeat(1300);
    expected.push(await source('settings', 'save', { address }));
  }
  await source('transfer', 'export');
  const complete = readFileSync(file, 'utf8');
  writeFileSync(file, complete.slice(0, complete.lastIndexOf('{"count":')));
  const target = open('target');
  await assert.rejects(target('transfer', 'import'), /导出包不完整/);
  assert.deepEqual(await target('settings', 'read'), []);
  writeFileSync(file, complete);
  await target('transfer', 'import');
  const byRef = (a, b) => a.$ref.localeCompare(b.$ref);
  assert.deepEqual((await target('settings', 'read')).sort(byRef), expected.sort(byRef));
  await assert.rejects(target('transfer', 'import'), /空资料目录/);
});

test('确认导入部分标记后整份替换非空资料目录，并保留目录外凭据', async t => {
  const { open, file, root } = fixture(t);
  const source = open('source');
  const copy = await source('settings', 'save', { address: '新地址', privateKey: '仅源端' });
  await source('transfer', 'export');
  const target = open('target');
  const old = await target('settings', 'save', { privateKey: '旧凭据', progress: 17 });
  const extra = join(root, 'target', '附件');
  mkdirSync(extra);
  writeFileSync(join(extra, '旧文件'), '旧附件');
  const credential = join(root, '系统凭据');
  writeFileSync(credential, '目录外凭据');
  await assert.rejects(target('transfer', 'import', { replace: 'true' }));
  assert.deepEqual(await target('settings', 'read'), [old]);
  const original = readFileSync(file, 'utf8');
  for (const [from, to, expected] of [
    ['新地址', '坏地址', /完整性/],
    ['"product":"example"', '"product":"other"', /产品/],
    ['"dataVersion":1', '"dataVersion":99', /资料版本/],
  ]) {
    writeFileSync(file, original.replace(from, to));
    await assert.rejects(target('transfer', 'import', { replace: true }), expected);
    assert.deepEqual(await target('settings', 'read'), [old]);
    assert.equal(readFileSync(join(extra, '旧文件'), 'utf8'), '旧附件');
  }
  const brokenText = Buffer.from(original);
  brokenText[brokenText.indexOf(Buffer.from('新地址'))] = 0xff;
  writeFileSync(file, brokenText);
  await assert.rejects(target('transfer', 'import', { replace: true }), { message: /导出包/, status: 400, outcome: 'rejected' });
  assert.deepEqual(await target('settings', 'read'), [old]);
  writeFileSync(file, original);
  await target('transfer', 'import', { replace: true });
  assert.deepEqual(await target('settings', 'read'), [{ ...copy, privateKey: '' }]);
  assert.equal(existsSync(extra), false);
  assert.equal(readFileSync(credential, 'utf8'), '目录外凭据');
});

test('资料目录内仍有产品页面时，整份替换会停止并保留当前入口', async t => {
  const { open, root } = fixture(t);
  const source = open('source');
  await source('transfer', 'export');
  const page = join(root, 'target', 'public');
  mkdirSync(page, { recursive: true });
  writeFileSync(join(page, 'index.html'), '<h1>笔记</h1>');
  const target = open('target', undefined, page);
  await assert.rejects(target('transfer', 'import', { replace: true }), /产品页面/);
  assert.equal(readFileSync(join(page, 'index.html'), 'utf8'), '<h1>笔记</h1>');
});

test('未启用预览的普通导出和空目录导入仍向访客开放，整份替换须单独授权', async t => {
  const { open } = fixture(t);
  const source = open('source');
  const incoming = await source('settings', 'save', { address: '导出内容' });
  assert.equal(await source('transfer', 'export', null, 'guest'), 1);
  const target = open('target', undefined, undefined, {});
  assert.equal(await target('transfer', 'import', null, 'guest'), 1);
  const saved = await target('settings', 'save', { address: '保留资料' });
  for (const entry of ['guest', 'local']) {
    await assert.rejects(target('transfer', 'import', { replace: true }, entry), { status: 403, outcome: 'rejected' });
    await assert.rejects(target('transfer', 'import', null, entry), { status: 409 });
  }
  assert.deepEqual(new Set(await target('settings', 'read')), new Set([incoming, saved]));
  const granted = open('granted', undefined, undefined, { transfer: { import: 'local' } });
  const original = await granted('settings', 'save', { address: '原内容' });
  await assert.rejects(granted('transfer', 'import', { replace: true }, 'guest'), { status: 403 });
  assert.deepEqual(await granted('settings', 'read'), [original]);
  assert.equal(await granted('transfer', 'import', { replace: true }), 1);
  assert.deepEqual(await granted('settings', 'read'), [incoming]);
});
