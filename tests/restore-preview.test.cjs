const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { createPhotoProduct } = require('../src/examples/photos/index.cjs');
const { openProduct } = require('../src/packages/core');
const { defineModel } = require('../src/packages/extension-contract');
const { createTransferModule } = require('../src/packages/transfer');

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-preview-'));
  const file = join(root, 'backup');
  const directory = join(root, 'target');
  const hosts = [];
  t.after(async () => {
    for (const host of hosts) await host.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function open(name, extra = [], grants = {}, afterRestore, transfer = {}) {
    const product = createPhotoProduct();
    const Setting = defineModel('setting', { title: '' });
    const tags = row => row.fields.title === '草稿' ? ['草稿'] : ['公开'];
    product.modules.push(...extra, {
      id: 'settings', models: [Setting], operations: {
        save(input, use) { return use(Setting).create(input); },
        list(_, use) { return use(Setting).get({}); },
      },
    }, createTransferModule({
      product: 'photos', file, defaultTags: ['公开'], confirmImport: true,
      fields: { 'notes:note': { title: tags, photo: tags } },
      ...transfer,
    }));
    product.managementAccess = { transfer: { preview: 'local', import: 'local', cancelImport: 'local' }, ...grants };
    if (afterRestore) product.modules.find(module => module.id === 'notes').afterRestore = afterRestore;
    const host = openProduct(product, join(root, name));
    hosts.push(host);
    host.startBackground();
    return async (path, input = null, entry = 'local') => {
      const response = await host.handle(new Request('http://product/api/modules/' + path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
      }), entry);
      if (!response.ok) throw Object.assign(new Error(await response.text()), { status: response.status });
      return (await response.json()).data;
    };
  }
  const source = open('source');
  async function save(call, title, content) {
    const photo = await call('attachments/save', { content });
    await call('notes/save', { title, photo });
    return photo;
  }
  const next = await save(source, '公开笔记', 'bmV3');
  await save(source, '草稿', 'ZHJhZnQ=');
  await source('transfer/export');
  return { open, source, save, next, file, directory, root };
}

const convertNotes = {
  dataVersion: 2,
  conversion: {
    steps: { 1: {
      required: { 'notes:note': ['title', 'photo'] },
      convert: records => records.filter(row => row.model === 'notes:note'),
    } },
    previewFields: { 'notes:note': ['title'] },
  },
};

function testRestore(title, run) {
  for (const [kind, transfer] of [['同版本', {}], ['跨版本', convertNotes]]) {
    test(kind + '恢复' + title, { timeout: 10000 }, t => run(t, transfer));
  }
}

test('跨版本转换只处理业务记录，预览校验原件且不能用目标附件补齐导出包', async t => {
  const { createHash } = require('node:crypto');
  const { open, file, next, save } = await setup(t);
  const call = open('target', [], {}, undefined, convertNotes);
  assert.equal(await save(call, '本机笔记', 'bmV3'), next);
  await assert.rejects(call('transfer/preview', null, 'guest'), { status: 403 });
  const preview = await call('transfer/preview');
  assert.equal(preview.incoming.attachments, 1);
  assert.doesNotMatch(JSON.stringify(preview), /bmV3/);
  await call('transfer/cancelImport', { token: preview.token });
  const [header, note, original] = (await readFile(file, 'utf8')).split('\n');
  for (const [records, error] of [
    [[note], /缺少必需附件/],
    [[note, original.replace('bmV3', 'YmFk')], /附件内容校验失败/],
  ]) {
    const body = [header, ...records].join('\n') + '\n';
    const sha256 = createHash('sha256').update(body).digest('hex');
    await writeFile(file, body + JSON.stringify({ count: records.length, sha256 }) + '\n');
    await assert.rejects(call('transfer/preview'), error);
    assert.equal(await call('attachments/read', { ref: next }), 'bmV3');
    assert.equal((await call('notes/list'))[0].title, '本机笔记');
  }
});

test('只导出公开笔记，预览列出将移除的全部资料和原件，确认后只读到选中内容', async t => {
  const { open, save, next, directory } = await setup(t);
  const call = open('target');
  const old = await save(call, '原笔记', 'b2xk');
  await call('settings/save', { title: '保密' });
  await writeFile(join(directory, 'old.txt'), '旧文件');
  const preview = await call('transfer/preview');
  assert.deepEqual(preview.incoming, { records: 1, models: { 'notes:note': 1 }, attachments: 1 });
  assert.deepEqual(preview.removed, {
    records: 2, models: { 'notes:note': 1, 'settings:setting': 1 }, attachments: 1, files: ['old.txt'],
  });
  assert.doesNotMatch(JSON.stringify(preview), /保密|草稿|b2xk|bmV3/);
  assert.equal(await call('attachments/read', { ref: old }), 'b2xk');
  assert.equal(await call('transfer/import', { token: preview.token }), 2);
  assert.deepEqual((await call('notes/list')).map(item => item.title), ['公开笔记']);
  assert.deepEqual(await call('settings/list'), []);
  assert.equal(await call('attachments/read', { ref: old }), null);
  assert.equal(await call('attachments/read', { ref: next }), 'bmV3');
  await assert.rejects(readFile(join(directory, 'old.txt')), { code: 'ENOENT' });
});

test('目标未导出的模型或其他文件变化时须重新预览，确认只能使用一次', async t => {
  const { open, directory } = await setup(t);
  const call = open('target');
  const other = join(directory, 'old.txt');
  await writeFile(other, '旧文件');
  for (const change of [
    () => call('settings/save', { title: '预览后写入' }),
    () => writeFile(other, '新文件'),
  ]) {
    const { token } = await call('transfer/preview');
    await change();
    await assert.rejects(call('transfer/import', { token }), /资料.*重新预览/);
    await assert.rejects(call('transfer/import', { token }), { status: 409 });
    assert.equal((await call('settings/list'))[0].title, '预览后写入');
  }
  assert.equal(await readFile(other, 'utf8'), '新文件');
});

testRestore('确认时重新核对所选文件，替换成另一份有效包后不能用原预览继续', async (t, transfer) => {
  const { open, file, source, save } = await setup(t);
  const call = open('target', [], {}, undefined, transfer);
  const old = await save(call, '保留', 'b2xk');
  const original = await readFile(file);
  const { token } = await call('transfer/preview', { file: 'ignored' });
  await source('transfer/export', ['草稿']);
  await assert.rejects(call('transfer/import', { token }), /导出包.*重新预览/);
  await writeFile(file, original);
  await assert.rejects(call('transfer/import', { token }), { status: 409 });
  assert.equal(await call('attachments/read', { ref: old }), 'b2xk');
  const retry = await call('transfer/preview');
  await writeFile(file, '损坏');
  await assert.rejects(call('transfer/import', { token: retry.token }), /导出包.*重新预览/);
  assert.equal((await call('notes/list'))[0].title, '保留');
});

test('跨版本恢复整理记录期间同一路径换成另一份有效包，保留原笔记和原件并要求重新预览', async t => {
  const { open, source, save } = await setup(t);
  let changed = false;
  const target = open('target', [], {}, async () => {
    if (!changed) await source('transfer/export', ['草稿']);
    changed = true;
  }, convertNotes);
  const old = await save(target, '保留', 'b2xk');
  const { token } = await target('transfer/preview');
  await assert.rejects(target('transfer/import', { token }), { status: 409, message: /导出包.*重新预览/ });
  assert.deepEqual((await target('notes/list')).map(row => row.title), ['保留']);
  assert.equal(await target('attachments/read', { ref: old }), 'b2xk');
  const latest = await target('transfer/preview');
  assert.equal(latest.conversion.incoming[0].fields.title, '草稿');
  assert.equal(await target('transfer/import', { token: latest.token }), 2);
  const [note] = await target('notes/list');
  assert.equal(note.title, '草稿');
  assert.equal(await target('attachments/read', { ref: note.photo }), 'ZHJhZnQ=');
  assert.equal(await target('attachments/read', { ref: old }), null);
});

testRestore('确认先停止受理，等发送和在途写入提交后发现冲突，保留回执并恢复调度', async (t, transfer) => {
  const { open } = await setup(t);
  const { createPushModule, registerPush } = require('../src/packages/push');
  const { createTasksModule } = require('../src/packages/tasks');
  const entered = Promise.withResolvers();
  const sent = Promise.withResolvers();
  const release = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const lateCalls = Promise.withResolvers();
  const resumed = Promise.withResolvers();
  let received = 0;
  const Record = defineModel('record', { text: '' });
  const writer = {
    id: 'work', models: [Record],
    operations: {
      post(_, use) {
        registerPush(use, { channel: 'test', target: '群', message: '提醒', dedupKey: 'one' });
      },
      list(_, use) { return use(Record).get({}); },
    },
    actions: {
      async save(_, { transaction }) {
        entered.resolve();
        await release.promise;
        return transaction(use => use(Record).create({ text: '在途' }));
      },
    },
    async background({ signal, call }) {
      if (received) return resumed.resolve();
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      stopped.resolve();
      lateCalls.resolve(await Promise.allSettled([
        call('tasks', 'run', { name: '检查' }),
        call('push', 'send', { channel: 'test', target: '群', message: '新提醒' }),
      ]));
    },
  };
  const push = createPushModule([{
    id: 'test', availability: () => ({ available: true }),
    async send(input, signal) {
      received++;
      sent.resolve();
      await release.promise;
      return { status: 'accepted', receipt: signal.aborted ? '发送被中止' : '已收' };
    },
  }], { reliable: true });
  const tasks = createTasksModule([{ name: '检查', run() {} }]);
  const call = open('target', [writer, push, tasks], {}, undefined, transfer);
  t.signal.addEventListener('abort', () => release.resolve(), { once: true });
  await call('work/post');
  await sent.promise;
  const saving = call('work/save');
  await entered.promise;
  const { token } = await call('transfer/preview');
  const importing = call('transfer/import', { token });
  try {
    assert.equal(await Promise.race([stopped.promise.then(() => '已暂停'), importing.then(() => '已替换')]), '已暂停');
    await assert.rejects(call('settings/save', { title: '新请求' }), { status: 503 });
  } finally { release.resolve(); }
  assert.equal((await saving).text, '在途');
  await assert.rejects(importing, /资料.*重新预览/);
  await resumed.promise;
  for (const result of await lateCalls.promise) {
    assert.equal(result.status, 'rejected');
    assert.match(result.reason.message, /停止受理/);
  }
  assert.deepEqual(await call('tasks/list'), []);
  assert.equal((await call('work/list'))[0].text, '在途');
  assert.deepEqual((await call('push/list'))[0].result, { status: 'accepted', receipt: '已收' });
  assert.deepEqual(await call('settings/list'), []);
  assert.equal(received, 1);
});

test('桌面 App 取消原生文件选择保持原资料，确认使用用户选中的包，忽略页面路径', async t => {
  const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
  const { file, directory } = await setup(t);
  const report = await runHostFixture(electron, 'preview-desktop.cjs', [directory, file]);
  assert.deepEqual(report, { canceled: null, unchanged: '原笔记', imported: '公开笔记', dialogs: 2 });
});

testRestore('取消和整理记录失败都保留原笔记、附件及执行计划，下一次仍自动触发', async (t, transfer) => {
  const { createTasksModule } = require('../src/packages/tasks');
  const { InvalidDraft } = require('../src/packages/extension-contract');
  const { planClock } = require('./fixtures/plan-clock.cjs');
  const { open, save } = await setup(t);
  const clock = planClock('2026-06-01T00:30Z');
  const name = '检查更新';
  const due = Promise.withResolvers();
  const tasks = createTasksModule([{ name, run({ id }) { due.resolve(id); } }], { clock });
  const call = open('target', [tasks], { tasks: { createPlan: 'local', listPlans: 'local' } }, () => {
    throw new InvalidDraft('记录整理失败');
  }, transfer);
  const old = await save(call, '原笔记', 'b2xk');
  const plan = await call('tasks/createPlan', { name, kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' });
  const canceled = await call('transfer/preview');
  await call('transfer/cancelImport', { token: canceled.token });
  await assert.rejects(call('transfer/import', { token: canceled.token }), { status: 409 });
  const { token } = await call('transfer/preview');
  await assert.rejects(call('transfer/import', { token }), /记录整理失败/);
  assert.equal((await call('notes/list'))[0].title, '原笔记');
  assert.equal(await call('attachments/read', { ref: old }), 'b2xk');
  assert.deepEqual(await call('tasks/listPlans'), [plan]);
  clock.set('2026-06-01T01:00Z');
  const id = await due.promise;
  assert.equal((await call('tasks/listPlans'))[0].lastRunId, id);
});

test('产品已停用的模块仍列入整份替换的移除范围', async t => {
  const { open, directory } = await setup(t);
  const Legacy = defineModel('item', { tags: [] });
  const product = createPhotoProduct();
  product.modules.push({
    id: 'legacy', models: [Legacy],
    operations: { save(_, use) { return use(Legacy).create({ tags: ['旧', '标记'] }); } },
  });
  const old = openProduct(product, directory);
  try {
    const response = await old.handle(new Request('http://product/api/modules/legacy/save', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null',
    }));
    assert.equal(response.status, 200);
  } finally { await old.close(); }
  const { removed } = await open('target')('transfer/preview');
  assert.deepEqual(removed.models, { 'legacy:item': 1 });
  assert.equal(removed.records, 1);
});

test('预览按实际注册模块的恢复规则列出跳过的工作，同名业务字段不产生误报', async t => {
  const { root, file } = await setup(t);
  const { openTaskHost } = require('./fixtures/task-host.cjs');
  const Run = defineModel('run', { status: 'pending' });
  const Reminder = defineModel('reminder', { result: '业务备注' });
  const tags = ['记录'];
  const product = {
    page: join(__dirname, 'fixtures/management-page'),
    modules: [
      { id: 'tasks', models: [Run], operations: {
        add(_, use) { return use(Run).create({}); },
        list(_, use) { return use(Run).get({}); },
      } },
      { id: 'push', models: [Reminder], operations: {
        add(_, use) { return use(Reminder).create({}); },
        list(_, use) { return use(Reminder).get({}); },
      } },
      createTransferModule({
        product: 'custom', file, defaultTags: tags, confirmImport: true,
        fields: { 'tasks:run': { status: tags }, 'push:reminder': { result: tags } },
      }),
    ],
    managementAccess: { transfer: { preview: 'local', import: 'local' } },
  };
  const host = await openTaskHost(product, join(root, 'custom'));
  try {
    const run = await host.call('tasks', 'add');
    const message = await host.call('push', 'add');
    await host.call('transfer', 'export');
    const { token, skipped } = await host.call('transfer', 'preview');
    assert.deepEqual(skipped, { tasks: [], messages: [] });
    await host.call('transfer', 'import', { token });
    assert.deepEqual(await host.read('tasks'), [run]);
    assert.deepEqual(await host.read('push'), [message]);
  } finally { await host.close(); }
});
