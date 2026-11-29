const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct, defineModel, createTransferModule, createNotesProduct } = require('./fixtures/transfer-product.cjs');

function fixture(t, addressTags = ['设置']) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-transfer-'));
  const file = join(root, 'product.jsonl');
  const Setting = defineModel('setting', { address: '', key: '', privateKey: '', progress: 0, memo: '' });
  const settings = { id: 'settings', models: [Setting], operations: {
    save(input, use) { return use(Setting).create(input); },
    read(_, use) { return use(Setting).get({}); },
  } };
  const transfer = createTransferModule({ product: 'example', file, defaultTags: ['设置'], fields: {
    'settings:setting': { address: addressTags, key: ['设置', '凭据'], privateKey: ['凭据'], progress: ['进度'] },
  } });
  const sessions = [];
  t.after(async () => {
    for (const session of sessions) await session.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function open(name, modules = [settings, transfer]) {
    const session = openProduct({ page: join(__dirname, '../src/examples/notes/dist/ui/vue'), modules }, join(root, name));
    sessions.push(session);
    return async (module, operation, input = null) => {
      const response = await session.handle(new Request('http://product/api/modules/' + module + '/' + operation, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
      }));
      if (!response.ok) throw new Error(await response.text());
      return (await response.json()).data;
    };
  }
  return { root, file, open, closeLast: () => sessions.pop().close() };
}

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
  const exporting = source('transfer', 'export');
  resume.resolve();
  await Promise.all([saving, exporting]);
  const target = open('target', modules);
  await target('transfer', 'import');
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
  await source('transfer', 'export');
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
