const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { cpSync, mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');
const { createCacheCleanup, DataDirectoryInUseError, openProduct } = require('../src/packages/core');
const { defineModel, InvalidDraft, json, nullable } = require('../src/packages/extension-contract');
const { limitDatabasePages } = require('./fixtures/limited-storage.cjs');
const { catalog, Season, batchProduct, conflictingBatch } = require('./fixtures/seasons.cjs');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-modules-'));
  const directory = join(root, 'data');
  const page = join(root, 'public');
  mkdirSync(page);
  writeFileSync(join(page, 'index.html'), '<!doctype html>');
  let session;
  t.after(() => {
    session?.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return {
    directory,
    page,
    open(options) {
      session?.close();
      session = undefined;
      session = openProduct({ page, ...options }, directory);
      return session;
    },
  };
}

function invoke(session, module, operation, input = null) {
  return session.handle(new Request('http://product/api/modules/' + encodeURIComponent(module) + '/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  }));
}

const Note = defineModel('item', { title: '' });
const Label = defineModel('item', { title: '' });

function moduleFor(id, model) {
  return { id, models: [model], operations: {
    create(fields, use) { return use(model).create(fields); },
    get(where, use) { return use(model).get(where); },
    update({ where, changes }, use) { return use(model).update(where, changes); },
    remove(where, use) { return use(model).remove(where); },
  } };
}
const notes = moduleFor('notes', Note);
const labels = { ...moduleFor('@example/labels', Label), requires: ['notes'] };

test('分步操作结束时等待已发起的事务，部分提交后不能报告明确拒绝', async t => {
  const writing = Promise.withResolvers();
  const release = Promise.withResolvers();
  const session = fixture(t).open({ modules: [{ ...notes, actions: {
    save(_, { transaction }) {
      void transaction(async use => {
        writing.resolve();
        await release.promise;
        use(Note).create({ title: '第一步已保存' });
      });
      throw new InvalidDraft('后续步骤被拒绝');
    },
  } }] });
  let settled = false;
  const outcome = invoke(session, 'notes', 'save')
    .then(response => response.status, error => error.message).finally(() => { settled = true; });
  try {
    await writing.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
  } finally { release.resolve(); await outcome; }
  assert.match(await outcome, /已部分提交/);
  assert.equal((await data(session, 'notes', 'get', {}))[0].title, '第一步已保存');
});

test('可订阅操作通过 GET 读取时不能写入或整份替换资料', async t => {
  const product = { ...notes, observable: ['create', 'replace'], operations: {
    ...notes.operations,
    create(_, use) { use(Note).create({ title: '订阅读取' }); },
    replace(_, use, snapshot) { snapshot.replaceAll(); },
  } };
  const session = fixture(t).open({ modules: [product] });
  await invoke(session, 'notes', 'create');
  for (const name of product.observable) {
    const result = await session.handle(new Request('http://product/api/modules/notes/' + name));
    assert.equal(result.status, 400);
    assert.match(await result.text(), /订阅读取不可修改资料/);
  }
  assert.equal((await data(session, 'notes', 'get', {})).length, 1);
});

async function data(session, module, op, input) {
  const response = await invoke(session, module, op, input);
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

test('可空字段区分省略、空值和零值，筛选、整批更新和业务唯一键仍遵守字段约束', async t => {
  const { open } = fixture(t);
  const fields = { title: '', episode: nullable(1), finished: nullable(false), note: nullable('') };
  const show = model => ({ modules: [moduleFor('shows', model)] });
  assert.throws(() => open(show(defineModel('series', fields, { unique: [['title', 'episode']] }))), /不可空的标量字段/);
  const session = open(show(defineModel('series', fields)));
  const call = (op, input) => data(session, 'shows', op, input);
  const first = await call('create', { title: '默认' });
  const unknown = await call('create', { title: '未知', episode: null, finished: null, note: null });
  const zero = await call('create', { title: '零集', episode: 0 });
  assert.deepEqual([first.episode, unknown.episode, zero.episode], [1, null, 0]);
  assert.deepEqual([unknown.finished, unknown.note], [null, null]);
  assert.deepEqual(await call('get', { episode: null }), [unknown]);
  assert.deepEqual(await call('get', { episode: { gte: 0, lt: 1 }, finished: false }), [zero]);
  assert.equal((await invoke(session, 'shows', 'update', { where: {}, changes: { episode: null, title: null } })).status, 400);
  assert.deepEqual(new Set(await call('get', {})), new Set([first, unknown, zero]));
  assert.equal(await call('update', { where: { episode: null }, changes: { episode: 4 } }), 1);
  assert.deepEqual(await call('get', { episode: 4 }), [{ ...unknown, episode: 4 }]);
});

test('可空字符串数组的未知值不匹配空列表，清空后不再匹配原成员', async t => {
  const Series = defineModel('series', { tags: nullable([]) });
  const session = fixture(t).open({ modules: [moduleFor('shows', Series)] });
  const call = (op, input) => data(session, 'shows', op, input);
  const empty = await call('create', {});
  const unknown = await call('create', { tags: null });
  assert.equal(unknown.tags, null);
  assert.deepEqual(await call('get', { tags: [] }), [empty]);
  await call('update', { where: { tags: null }, changes: { tags: ['追剧', '追剧'] } });
  const where = { tags: { contains: '追剧' } };
  assert.deepEqual(await call('get', where), [{ ...unknown, tags: ['追剧', '追剧'] }]);
  await call('update', { where, changes: { tags: null } });
  assert.deepEqual(await call('get', where), []);
  assert.deepEqual(await call('get', { tags: null }), [unknown]);
});

test('嵌套 JSON 字段以整值替换，只有显式声明可空时才接受顶层空值', async t => {
  const { open } = fixture(t);
  const fields = { title: '', info: json({ seasons: [] }), extra: nullable(json([])) };
  const show = model => ({ modules: [moduleFor('shows', model)] });
  assert.throws(() => open(show(defineModel('series', fields, { unique: [['info']] }))), /不可空的标量字段/);
  const session = open(show(defineModel('series', fields)));
  const call = (op, input) => data(session, 'shows', op, input);
  const saved = await call('create', { extra: null });
  assert.deepEqual(saved.info, { seasons: [] });
  assert.equal(saved.extra, null);
  const info = { seasons: [{ number: 1, notes: [null, false, '首季'] }], previous: true };
  await call('update', { where: { extra: null }, changes: { info } });
  assert.deepEqual(await call('get', {}), [{ ...saved, info }]);
  const replacement = { seasons: [{ number: 2 }] };
  await call('update', { where: {}, changes: { info: replacement, extra: [1, true, ''] } });
  const rejected = await invoke(session, 'shows', 'update', { where: {}, changes: { title: '无效', info: null } });
  assert.equal(rejected.status, 400);
  assert.equal((await invoke(session, 'shows', 'get', { info: { contains: '首季' } })).status, 400);
  assert.deepEqual(await call('get', {}), [{ ...saved, info: replacement, extra: [1, true, ''] }]);
});

test('JSON 默认值和操作内生成的资料必须能无损保存，拒绝非法值后回滚同次操作', async t => {
  const { open } = fixture(t);
  const cycle = {};
  cycle.self = cycle;
  const invalid = [
    undefined, { value: undefined }, [NaN], { n: Infinity }, [1n], [Symbol()], { f() {} },
    new Date(), new Map(), Array(2), cycle, { [Symbol()]: 1 },
  ];
  const bad = defineModel('series', { info: json({ list: [Infinity] }) });
  assert.throws(() => open({ modules: [moduleFor('shows', bad)] }), /JSON.*info/);
  const Series = defineModel('series', { info: json({}) });
  const shows = moduleFor('shows', Series);
  shows.operations.attempt = (index, use) => {
    use(Series).create({});
    use(Series).update({}, { info: invalid[index] });
  };
  const session = open({ modules: [shows] });
  for (const index of invalid.keys()) {
    const response = await invoke(session, 'shows', 'attempt', index);
    assert.equal(response.status, 400, '非法值序号 ' + index);
    assert.match(await response.text(), /JSON.*info/);
  }
  assert.deepEqual(await data(session, 'shows', 'get', {}), []);
});

test('Server 保存多季资料，桌面 App 显示未知集数和零集并整值更新，交回后读到同一份资料', async t => {
  const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
  const { openTaskHost } = require('./fixtures/task-host.cjs');
  const product = require('../src/examples/series/product.cjs');
  const { directory } = fixture(t);
  const server = await openTaskHost(product, directory);
  let original;
  try {
    original = await server.call('series', 'seed');
    assert.deepEqual(original.map(row => row.episodes), [1, null, 0]);
    assert.deepEqual(original[0].details, { titles: [{ number: 1, name: '启程' }] });
  } finally { await server.close(); }
  const { before, labels, after } = await runHostFixture(electron, 'series-handoff.cjs', [directory]);
  assert.deepEqual(before, original);
  assert.deepEqual(labels, ['1 集', '未知', '0 集']);
  const expected = original.slice();
  expected[1] = { ...original[1], episodes: 1, details: { titles: [{ number: 1, name: '归途' }] } };
  assert.deepEqual(after, expected);
  const next = await openTaskHost(product, directory);
  try {
    const restored = await next.read('series');
    assert.deepEqual(restored, expected);
    t.diagnostic(JSON.stringify({ before, labels, after, restored }));
  } finally { await next.close(); }
});

test('批量写入按输入顺序创建、更新并跳过重复，逐项返回当时的记录', async t => {
  const session = fixture(t).open({ modules: [catalog] });
  const fields = { work: 'A', season: 1, slug: 'a1', episode: 5, tags: ['在追'] };
  const results = await data(session, 'catalog', 'save', [
    { operation: 'create', fields },
    { operation: 'upsert', key: ['work', 'season'], fields: { work: 'A', season: 1, episode: 6 } },
    { operation: 'insertIgnore', key: ['slug'], fields: { slug: 'a1', episode: 7 } },
  ]);
  const first = { $ref: results[0].record.$ref, ...fields, id: 0 };
  const latest = { ...first, episode: 6 };
  assert.ok(first.$ref);
  assert.deepEqual(results, [
    { status: 'created', record: first },
    { status: 'updated', record: latest },
    { status: 'skipped', record: latest },
  ]);
  assert.deepEqual(await data(session, 'catalog', 'get', {}), [latest]);
});

test('批量写入拒绝非数组、缺项和不支持的操作，已处理的项一起撤销', async t => {
  const session = fixture(t).open({ modules: [catalog] });
  const first = { operation: 'create', fields: { work: 'A', season: 1, slug: 'a1' } };
  for (const items of [[first, { operation: 'remove', key: {} }], [first, null], first]) {
    const response = await invoke(session, 'catalog', 'save', items);
    assert.equal(response.status, 400);
    assert.deepEqual(await data(session, 'catalog', 'get', {}), []);
  }
});

test('批量写入末项违反另一组业务唯一键，即使业务捕获错误也拒绝整次保存', async t => {
  const session = fixture(t).open({ modules: [{ ...catalog, operations: {
    ...catalog.operations,
    attempt(items, use) {
      use(Season).update({}, { tags: ['更新中'] });
      try {
        return use(Season).batch(items);
      } catch (error) {
        if (!(error instanceof InvalidDraft)) throw error;
        return '已处理';
      }
    },
  } }] });
  const first = await data(session, 'catalog', 'create', { work: 'A', season: 1, slug: 'a1', episode: 5 });
  const response = await invoke(session, 'catalog', 'attempt', conflictingBatch);
  assert.equal(response.status, 400);
  assert.equal(response.headers.get('noyau-operation-outcome'), 'rejected');
  assert.match(await response.text(), /业务唯一键冲突/);
  assert.deepEqual(await data(session, 'catalog', 'get', {}), [first]);
});

test('批量写入提交后订阅者读到整批结果，全部跳过、空批和失败均不通知', async t => {
  const session = fixture(t).open({ modules: [catalog] });
  const read = async (since = '') => (await session.handle(new Request(
    'http://product/api/modules/catalog/list?since=' + since,
  ))).json();
  const save = items => data(session, 'catalog', 'save', items);
  const empty = await read();
  const changed = read(empty.revision);
  const items = [1, 3].map(season => ({
    operation: 'insertIgnore', key: ['slug'], fields: { work: 'A', season, slug: 'a' + season },
  }));
  const results = await save(items);
  assert.deepEqual(results.map(row => row.status), ['created', 'created']);
  const saved = await changed;
  assert.notEqual(saved.revision, empty.revision);
  assert.deepEqual(saved.data, results.map(row => row.record));
  const retry = await save(items);
  assert.deepEqual(retry, saved.data.map(record => ({ status: 'skipped', record })));
  assert.deepEqual(await read(), saved);
  assert.deepEqual(await save([]), []);
  assert.deepEqual(await read(), saved);
  assert.equal((await invoke(session, 'catalog', 'save', conflictingBatch)).status, 400);
  assert.deepEqual(await read(), saved);
});

test('Server 后台任务和桌面 App 页面批量写入同一操作，换端只读到成功保存的进度', { timeout: 30000 }, async t => {
  const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
  const { openTaskHost, waitForSettledTasks } = require('./fixtures/task-host.cjs');
  const { page, directory } = fixture(t);
  const receipt = {};
  const open = () => openTaskHost(batchProduct(page, receipt), directory);
  const server = await open();
  let progress, id;
  try {
    id = await server.call('tasks', 'run', { name: '更新进度' });
    const records = await waitForSettledTasks(server.read, t.signal);
    assert.deepEqual(records.map(row => [row.id, row.status]), [[id, 'completed']]);
    assert.match(receipt.rejected, /业务唯一键冲突/);
    const first = receipt.saved[0].record;
    progress = { ...first, episode: 6 };
    assert.deepEqual(receipt.saved, [
      { status: 'created', record: { ...first, episode: 5 } },
      { status: 'updated', record: progress },
    ]);
    assert.deepEqual(await server.read('catalog'), [progress]);
  } finally { await server.close(); }
  const desktop = await runHostFixture(electron, 'seasons.cjs', ['batch', directory, page]);
  assert.deepEqual(desktop.before, [progress]);
  const latest = { ...progress, episode: 7 };
  assert.deepEqual(desktop.saved, [
    { status: 'updated', record: latest },
    { status: 'skipped', record: latest },
  ]);
  assert.match(desktop.rejected, /业务唯一键冲突/);
  assert.deepEqual(desktop.after, [latest]);
  const next = await open();
  try {
    assert.deepEqual(await next.read('catalog'), [latest]);
    t.diagnostic(JSON.stringify({ id, receipt, desktop }));
  } finally { await next.close(); }
});

test('按键保存进度时新建或更新同一条记录，保留原引用和未提交的字段', async t => {
  const session = fixture(t).open({ modules: [catalog] });
  const key = ['work', 'season'];
  const fields = { work: 'A', season: 1, slug: 'a1', episode: 5, tags: ['在追'] };
  const saved = await data(session, 'catalog', 'upsert', { key, fields });
  assert.equal(saved.status, 'created');
  assert.ok(saved.record.$ref);
  assert.equal(saved.record.episode, 5);
  const updated = await data(session, 'catalog', 'upsert', {
    key, fields: { work: 'A', season: 1, episode: 6 },
  });
  const expected = { ...saved.record, episode: 6 };
  assert.deepEqual(updated, { status: 'updated', record: expected });
  assert.deepEqual(await data(session, 'catalog', 'get', { $ref: saved.record.$ref }), [expected]);
  assert.deepEqual(await data(session, 'catalog', 'get', {}), [expected]);
});

test('按键登记事件只在首次创建提醒，重复时保留原记录且不通知订阅者', async t => {
  const session = fixture(t).open({ modules: [catalog] });
  const read = async () => (await session.handle(new Request('http://product/api/modules/catalog/history'))).json();
  const empty = await read();
  const fields = { work: 'A', season: 1, episode: 6, title: '初见' };
  const first = await data(session, 'catalog', 'discover', fields);
  assert.equal(first.status, 'created');
  assert.ok(first.record.$ref);
  const saved = await read();
  assert.notEqual(saved.revision, empty.revision);
  assert.deepEqual(saved.data.events, [first.record]);
  assert.deepEqual(saved.data.reminders.map(row => row.event), [first.record.$ref]);
  const retry = await data(session, 'catalog', 'discover', { ...fields, title: '重试' });
  assert.deepEqual(retry, { status: 'skipped', record: first.record });
  assert.deepEqual(await read(), saved);
});

test('按键写入遇到另一条记录占用的业务唯一键时拒绝保存，不能当成重复跳过', async t => {
  const session = fixture(t).open({ modules: [catalog] });
  const fields = { work: 'A', season: 1, slug: 'a1', episode: 5 };
  const first = await data(session, 'catalog', 'create', fields);
  const second = await data(session, 'catalog', 'create', { work: 'A', season: 2, slug: 'a2' });
  for (const operation of ['upsert', 'insertIgnore']) {
    for (const attempt of [
      { key: ['work', 'season'], fields: { ...fields, season: 3 } },
      { key: ['work', 'season'], fields: { ...fields, season: 2 } },
      { key: ['slug'], fields: { ...fields, slug: 'a2' } },
    ]) {
      const response = await invoke(session, 'catalog', operation, attempt);
      assert.equal(response.status, 400, JSON.stringify({ operation, attempt }));
      assert.match(await response.text(), /业务唯一键冲突/);
    }
  }
  const same = await data(session, 'catalog', 'insertIgnore', { key: ['slug'], fields });
  assert.deepEqual(same, { status: 'skipped', record: first });
  assert.deepEqual(new Set(await data(session, 'catalog', 'get', {})), new Set([first, second]));
});

test('按键写入要求完整的已声明键，重复提交也校验字段', async t => {
  const session = fixture(t).open({ modules: [catalog] });
  const fields = { work: 'A', season: 0, slug: 'a0' };
  const key = ['season', 'work'];
  const saved = await data(session, 'catalog', 'insertIgnore', { key, fields });
  assert.equal(saved.status, 'created');
  for (const operation of ['upsert', 'insertIgnore']) {
    for (const attempt of [
      { key: [], fields },
      { key: ['work'], fields },
      { key: ['work', 'work'], fields },
      { key: ['id'], fields: { ...fields, id: 0 } },
      { key, fields: { work: 'A', slug: 'a0' } },
      { key, fields: { work: 'B', season: 1 } },
      { key, fields: { ...fields, episode: null } },
      { key, fields: { ...fields, season: { gte: 0 } } },
      { key, fields: { ...fields, unknown: 0 } },
    ]) {
      const response = await invoke(session, 'catalog', operation, attempt);
      assert.equal(response.status, 400, JSON.stringify({ operation, attempt }));
    }
  }
  assert.deepEqual(await data(session, 'catalog', 'get', {}), [saved.record]);
});

test('按键保存进度并登记事件，桌面 App 接管重试后 Server 读回原引用和唯一提醒', { timeout: 30000 }, async t => {
  const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
  const { openTaskHost } = require('./fixtures/task-host.cjs');
  const { page, directory } = fixture(t);
  const product = { page, modules: [catalog] };
  const open = () => openTaskHost(product, directory);
  const key = ['work', 'season'];
  const fields = { work: 'A', season: 1, slug: 'a1', episode: 5 };
  const event = { work: 'A', season: 1, episode: 6, title: '初见' };
  const server = await open();
  let first, progress, history;
  try {
    first = await server.call('catalog', 'upsert', { key, fields });
    progress = await server.call('catalog', 'upsert', { key, fields: { ...fields, episode: 6 } });
    assert.deepEqual(progress, { status: 'updated', record: { ...first.record, episode: 6 } });
    const attempts = await Promise.all([1, 2].map(() => server.call('catalog', 'discover', event)));
    assert.deepEqual(attempts.map(result => result.status).sort(), ['created', 'skipped']);
    history = await server.call('catalog', 'history');
    assert.deepEqual(history.events, [attempts[0].record]);
    assert.deepEqual(history.reminders.map(item => item.event), [attempts[0].record.$ref]);
  } finally { await server.close(); }
  const desktop = await runHostFixture(electron, 'seasons.cjs', ['retry', directory, page]);
  const skipped = { status: 'skipped', record: history.events[0] };
  assert.deepEqual(desktop, { seasons: [progress.record], progress, event: skipped, history });
  const next = await open();
  try {
    assert.deepEqual(await next.call('catalog', 'get', { $ref: first.record.$ref }), [progress.record]);
    assert.deepEqual(await next.call('catalog', 'discover', event), skipped);
    assert.deepEqual(await next.call('catalog', 'history'), history);
    t.diagnostic(JSON.stringify(desktop));
  } finally { await next.close(); }
});

test('业务唯一键允许同作品不同季共存，组合键与单字段键分别拒绝重复', async t => {
  const session = fixture(t).open({ modules: [catalog, moduleFor('archive', Season)] });
  const first = { work: 'A', season: 1, slug: 'a1', id: 42 };
  const second = { ...first, season: 2, slug: 'a2' };
  const a = await data(session, 'catalog', 'create', first);
  const b = await data(session, 'catalog', 'create', second);
  assert.notEqual(a.$ref, b.$ref);
  for (const duplicate of [{ ...first, slug: 'a3' }, { ...second, work: 'B' }]) {
    const rejected = await invoke(session, 'catalog', 'create', duplicate);
    assert.equal(rejected.status, 400);
    assert.match(await rejected.text(), /业务唯一键/);
  }
  assert.deepEqual(new Set(await data(session, 'catalog', 'get', { id: 42 })), new Set([a, b]));
  const copy = await data(session, 'archive', 'create', first);
  assert.notEqual(copy.$ref, a.$ref);
});

test('创建时必须显式给出每组业务唯一键，零值有效，更新其他字段时键可省略', async t => {
  const session = fixture(t).open({ modules: [catalog] });
  for (const fields of [{ work: 'A', slug: 'a1' }, { work: 'A', season: 0 }, { work: 'B', season: null, slug: 'b' }]) {
    const response = await invoke(session, 'catalog', 'create', fields);
    assert.equal(response.status, 400);
  }
  const saved = await data(session, 'catalog', 'create', { work: 'A', season: 0, slug: 'a1' });
  await data(session, 'catalog', 'update', { where: { $ref: saved.$ref }, changes: { id: 2 } });
  assert.deepEqual(await data(session, 'catalog', 'get', {}), [{ ...saved, id: 2 }]);
});

test('更新与业务唯一键冲突时保留整组原资料，改到可用的键仍沿用对象引用', async t => {
  const f = fixture(t);
  const options = { modules: [catalog] };
  const session = f.open(options);
  const first = await data(session, 'catalog', 'create', { work: 'A', season: 1, slug: 'a1' });
  const second = await data(session, 'catalog', 'create', { work: 'A', season: 2, slug: 'a2' });
  for (const changes of [{ slug: 'a1' }, { season: 3, tags: ['已修改'] }]) {
    const rejected = await invoke(session, 'catalog', 'update', { where: { work: 'A' }, changes });
    assert.equal(rejected.status, 400);
    assert.match(await rejected.text(), /业务唯一键/);
    assert.deepEqual(new Set(await data(session, 'catalog', 'get', {})), new Set([first, second]));
  }
  await data(session, 'catalog', 'update', { where: { $ref: second.$ref }, changes: { season: 3 } });
  assert.deepEqual(await data(f.open(options), 'catalog', 'get', { work: 'A', season: 3 }), [{ ...second, season: 3 }]);
});

test('启动时拒绝空的、重复的或包含非标量字段的业务唯一键', t => {
  const f = fixture(t);
  for (const unique of [null, 'id', ['id'], [[]], [['id', 'id']], [['id', 'work'], ['work', 'id']],
    [['tags']], [['$ref']], [['missing']]]) {
    const model = defineModel('season', { id: 0, work: '', tags: [] }, { unique });
    assert.throws(() => f.open({ modules: [moduleFor('catalog', model)] }), /业务唯一键/);
  }
});

test('业务唯一键只约束当前模型显式声明的组合，普通 id 和已取消约束的字段允许重复', async t => {
  const f = fixture(t);
  const open = unique => f.open({ modules: [
    moduleFor('catalog', defineModel('season', { id: 0, preview: false }, { unique })),
  ] });
  const fields = { id: 0, preview: false };
  const constrained = open([['id', 'preview']]);
  await data(constrained, 'catalog', 'create', fields);
  assert.equal((await invoke(constrained, 'catalog', 'create', fields)).status, 400);
  await data(constrained, 'catalog', 'create', { ...fields, preview: true });
  const unrestricted = open(undefined);
  await data(unrestricted, 'catalog', 'create', fields);
  assert.equal((await data(unrestricted, 'catalog', 'get', fields)).length, 2);
});

test('Server 并发登记同一业务唯一键只成功一次，桌面 App 接管后按键读回原引用', { timeout: 30000 }, async t => {
  const { serve } = require('../src/packages/server');
  const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
  const { request } = require('./fixtures/task-host.cjs');
  const { page, directory } = fixture(t);
  const server = await serve({ page, modules: [catalog] }, directory, 0);
  let saved;
  try {
    const results = await Promise.allSettled(['a1', 'alias'].map(slug =>
      request(['catalog', 'create', { work: 'A', season: 1, slug }], server.url)));
    assert.deepEqual(results.map(result => result.status).sort(), ['fulfilled', 'rejected']);
    assert.match(results.find(result => result.status === 'rejected').reason.message, /业务唯一键/);
    saved = results.find(result => result.status === 'fulfilled').value;
    assert.ok(saved.$ref);
  } finally { await server.close(); }
  const { seasons } = await runHostFixture(electron, 'seasons.cjs', [directory, page]);
  assert.deepEqual(seasons, [saved]);
  t.diagnostic(JSON.stringify({ saved, seasons }));
});

test('清理可重建缓存只删除声明模型的记录，空声明与重复清理都保留其他资料', async t => {
  const Thumbnail = defineModel('thumbnail', { bytes: '' });
  const gallery = moduleFor('gallery', Thumbnail);
  gallery.operations.clear = createCacheCleanup([Thumbnail]);
  gallery.operations.clearNone = createCacheCleanup([]);
  const other = moduleFor('archive', Thumbnail);
  const options = { modules: [gallery, other] };
  const f = fixture(t);
  const session = f.open(options);
  const saved = await data(session, 'archive', 'create', { bytes: 'AP8=' });
  const thumbnail = await data(session, 'gallery', 'create', { bytes: 'AA==' });
  assert.equal(await data(session, 'gallery', 'clearNone', ['gallery:thumbnail']), 0);
  assert.deepEqual(await data(session, 'gallery', 'get', {}), [thumbnail]);
  assert.equal(await data(session, 'gallery', 'clear', ['archive:thumbnail']), 1);
  assert.equal(await data(session, 'gallery', 'clear'), 0);
  const reopened = f.open(options);
  assert.deepEqual(await data(reopened, 'gallery', 'get', {}), []);
  assert.deepEqual(await data(reopened, 'archive', 'get', {}), [saved]);
});

test('一次清理多个可重建缓存模型，声明中存在未注册模型时撤销整次清理', async t => {
  const Small = defineModel('small', { bytes: '' });
  const Large = defineModel('large', { bytes: '' });
  const Missing = defineModel('missing', {});
  const options = { modules: [{
    id: 'gallery', models: [Small, Large],
    operations: {
      seed(_, use) {
        use(Small).create({ bytes: 'AA==' });
        use(Large).create({ bytes: 'AP8=' });
      },
      invalid: createCacheCleanup([Small, Missing]),
      clear: createCacheCleanup([Small, Large]),
    },
  }] };
  const f = fixture(t);
  const session = f.open(options);
  await data(session, 'gallery', 'seed');
  await assert.rejects(invoke(session, 'gallery', 'invalid'), /未注册模型/);
  assert.equal(await data(f.open(options), 'gallery', 'clear'), 2);
});

test('原路径与符号链接竞争同一资料目录，真实副本独立打开', async t => {
  const f = fixture(t);
  const product = { page: f.page, modules: [notes] };
  const seed = f.open(product);
  const saved = await data(seed, 'notes', 'create', { title: '复制前' });
  await seed.close();
  const copy = f.directory + '-copy';
  cpSync(f.directory, copy, { recursive: true });
  const alias = f.directory + '-alias';
  symlinkSync(f.directory, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const original = f.open(product);
  assert.throws(() => openProduct(product, alias), DataDirectoryInUseError);
  assert.throws(() => openProduct({ ...product, page: join(f.page, '缺失') }, alias), DataDirectoryInUseError);
  const duplicate = openProduct(product, copy);
  try {
    assert.deepEqual(await data(duplicate, 'notes', 'get', {}), [saved]);
    await data(duplicate, 'notes', 'remove', {});
    assert.deepEqual(await data(original, 'notes', 'get', {}), [saved]);
  } finally {
    await duplicate.close();
  }
});

test('两个进程同时打开原路径和别名时恰有一个成功，持有方卡住仍占用目录', async t => {
  const f = fixture(t);
  mkdirSync(f.directory);
  const alias = f.directory + '-alias';
  symlinkSync(f.directory, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const children = [f.directory, alias].map(directory =>
    fork(join(__dirname, 'fixtures/directory-owner.cjs'), [directory, f.page]));
  const exits = children.map(child => once(child, 'exit'));
  const messages = () => Promise.all(children.map(async child => {
    const [message] = await once(child, 'message', { signal: AbortSignal.timeout(10000) });
    return message;
  }));
  try {
    assert.deepEqual(await messages(), ['就绪', '就绪']);
    const opened = messages();
    for (const child of children) child.send('打开');
    assert.deepEqual((await opened).sort(), ['已占用', '已打开']);
    assert.throws(() => f.open({ modules: [] }), DataDirectoryInUseError);
  } finally {
    for (const child of children) child.kill('SIGKILL');
    await Promise.all(exits);
  }
  f.open({ modules: [] });
});

test('模块与扩展使用相同模型名和业务条件时各自读写自己的对象', async t => {
  const f = fixture(t);
  const options = { modules: [notes, labels] };
  let session = f.open(options);
  const first = await data(session, 'notes', 'create', { title: '同名' });
  const second = await data(session, 'notes', 'create', { title: '同名' });
  const other = await data(session, '@example/labels', 'create', { title: '同名' });
  assert.notEqual(first.$ref, second.$ref);
  assert.equal(await data(session, 'notes', 'update', { where: { title: '同名' }, changes: { title: '修改' } }), 2);
  session = f.open(options);
  assert.deepEqual(await data(session, 'notes', 'get', { title: '同名' }), []);
  assert.deepEqual(await data(session, '@example/labels', 'get', { title: '同名' }), [other]);
  assert.equal((await data(session, 'notes', 'get', { title: '修改' })).length, 2);
  assert.deepEqual(await data(session, 'notes', 'get', { $ref: first.$ref, title: '同名' }), []);
  assert.equal(await data(session, 'notes', 'remove', { title: '修改' }), 2);
  assert.equal(await data(session, 'notes', 'remove', { title: '修改' }), 0);
  assert.equal((await invoke(session, 'notes', 'toString')).status, 404);
});

test('缺少依赖、同名模型和非法字段在启动时报告，模型初始化失败整体回滚', t => {
  const f = fixture(t);
  assert.throws(() => f.open({ modules: [notes, notes] }), /重复.*notes/);
  assert.throws(() => f.open({ modules: [labels] }), /依赖.*notes/);
  assert.throws(() => f.open({ modules: [{ ...notes, models: [Note, Label] }] }), /重复.*模型/);
  assert.throws(() => f.open({ modules: [notes, moduleFor('bad', defineModel('item', { title: '', Title: '' }))] }), /重复.*字段/);
  const db = new DatabaseSync(join(f.directory, 'noyau.sqlite'));
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table'").get().n, 0);
  } finally { db.close(); }
  f.open({ modules: [notes] });
});

test('读改删共享条件语义，列表、布尔值和自定义 id 可以组合筛选', async t => {
  const Project = defineModel('project', { id: 0, active: false, score: 0, tags: ['默认'] });
  const projects = moduleFor('projects', Project);
  const session = fixture(t).open({ modules: [notes, { ...projects, operations: {
    ...projects.operations,
    foreign(_, use) { return use(Note).get({}); },
  } }] });
  const call = (op, value) => data(session, 'projects', op, value);
  await assert.rejects(invoke(session, 'projects', 'foreign'), /未注册模型/);
  for (const tags of [['b', 'a', 'b'], ['b', 'a'], ['b', 'a', 'b']]) {
    await call('create', { id: 42, active: true, tags });
  }
  await call('create', {});
  const where = { id: 42, active: true, tags: ['b', 'a', 'b'] };
  assert.equal((await call('get', where)).length, 2);
  assert.deepEqual(await call('get', { tags: ['a', 'b', 'b'] }), []);
  assert.equal(await call('update', { where, changes: { id: 5, active: false, score: 4.5, tags: [] } }), 2);
  assert.deepEqual(await call('get', where), []);
  assert.equal((await call('get', { tags: [], id: 5, score: 4.5 })).length, 2);
  assert.equal(await call('remove', { tags: { contains: 'b' }, active: true }), 1);
  assert.equal(await call('update', { where, changes: { score: 3 } }), 0);
  assert.equal(await call('update', { where: {}, changes: { score: 0 } }), 3);
  assert.equal(await call('update', { where: {}, changes: {} }), 3);
  for (const bad of [null, [], 'id', { unknown: 'x' }, { tags: { contains: 'a', other: 4 } }, { active: 1 }]) {
    assert.equal((await invoke(session, 'projects', 'get', bad)).status, 400);
    assert.equal((await invoke(session, 'projects', 'update', { where: bad, changes: { score: 7 } })).status, 400);
    assert.equal((await invoke(session, 'projects', 'remove', bad)).status, 400);
  }
  assert.equal((await call('get', { score: 0 })).length, 3);
  assert.equal(await call('remove', {}), 3);
  assert.deepEqual(await call('get', {}), []);
});

test('范围筛选可分别包含或排除上下界，并与等值和列表成员条件组合', async t => {
  const Item = defineModel('item', { time: 0, day: '', unread: true, tags: [] });
  const session = fixture(t).open({ modules: [moduleFor('items', Item)] });
  const create = fields => data(session, 'items', 'create', fields);
  for (const time of [0, 1, 2]) await create({ time, day: '2026-12-1' + time, tags: ['历史'] });
  await create({ time: 1, unread: false, tags: ['历史'] });
  await create({ time: 1, tags: ['历史剧'] });
  async function times(where) {
    const rows = await data(session, 'items', 'get', { ...where, unread: true, tags: { contains: '历史' } });
    return rows.map(row => row.time).sort();
  }
  assert.deepEqual(await times({ time: { gte: 0, lte: 2 } }), [0, 1, 2]);
  assert.deepEqual(await times({ time: { gt: 0, lte: 2 } }), [1, 2]);
  assert.deepEqual(await times({ time: { gte: 0, lt: 2 } }), [0, 1]);
  assert.deepEqual(await times({ time: { gt: 0, lt: 2 } }), [1]);
  assert.deepEqual(await times({ time: { lte: 0 } }), [0]);
  assert.deepEqual(await times({ day: { gte: '2026-12-11' } }), [1, 2]);
  for (const time of [{}, { gt: '1' }, { gt: 0, gte: 1 }, { lt: 2, lte: 1 }, { lte: 2, other: 1 }]) {
    assert.equal((await invoke(session, 'items', 'remove', { time })).status, 400);
  }
  assert.deepEqual(await times({}), [0, 1, 2]);
});

test('标题筛选查找连续片段，按字面匹配符号，只有指定时才忽略大小写', async t => {
  const session = fixture(t).open({ modules: [notes] });
  const first = await data(session, 'notes', 'create', { title: '长安十二时辰 Épisode A' });
  const second = await data(session, 'notes', 'create', { title: '长夜平安 épisode a 100%_完成' });
  const find = title => data(session, 'notes', 'get', { title });
  assert.deepEqual(await find({ contains: '长安' }), [first]);
  assert.deepEqual(await find({ contains: '%_' }), [second]);
  assert.deepEqual(await find({ contains: 'épisode a' }), [second]);
  assert.deepEqual(await find({ contains: 'A', ignoreCase: false }), [first]);
  assert.deepEqual((await find({ contains: 'ÉPISODE A', ignoreCase: true })).map(row => row.$ref).sort(),
    [first.$ref, second.$ref].sort());
  for (const title of [{ contains: 3 }, { ignoreCase: true }, { contains: 'a', ignoreCase: 1 }, { contains: '长', lt: '安' }]) {
    assert.equal((await invoke(session, 'notes', 'remove', { title })).status, 400);
  }
  assert.equal((await data(session, 'notes', 'get', {})).length, 2);
});

test('同一业务操作批量修改和删除多个模型，失败时一起回滚', async t => {
  const Task = defineModel('task', { title: '', labels: [] });
  const Project = defineModel('project', { title: '' });
  const module = { id: 'planning', models: [Project, Task], operations: {
    seed(_, use) {
      for (let i = 0; i < 2; i++) {
        use(Project).create({ title: '计划' });
        use(Task).create({ title: '任务', labels: ['工作'] });
      }
    },
    async discard(_, use) {
      use(Project).remove({ title: '计划' });
      await Promise.resolve();
      use(Task).update({ labels: { contains: '工作' } }, { title: '改名', labels: [] });
      throw new InvalidDraft('草稿无效');
    },
    counts(_, use) { return [use(Project).get({ title: '计划' }).length, use(Task).get({ labels: ['工作'] }).length]; },
  } };
  const f = fixture(t);
  const options = { modules: [module] };
  const session = f.open(options);
  await data(session, 'planning', 'seed');
  assert.equal((await invoke(session, 'planning', 'discard')).status, 400);
  assert.deepEqual(await data(f.open(options), 'planning', 'counts'), [2, 2]);
});

test('并发操作依次读到前一次提交，关闭资料目录会等待已受理的操作', async t => {
  const f = fixture(t);
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let finished;
  const Counter = defineModel('counter', { value: 0 });
  const counters = {
    id: 'counters', models: [Counter],
    operations: {
      async increment(wait, use) {
        const counts = use(Counter);
        const [current] = counts.get({});
        if (wait) {
          started.resolve();
          await resume.promise;
        }
        if (current) counts.update({}, { value: current.value + 1 });
        else counts.create({ value: 1 });
        finished = counts;
      },
      read(_, use) { return use(Counter).get({})[0]?.value; },
    },
  };
  const session = f.open({ modules: [counters] });
  const first = invoke(session, 'counters', 'increment', true);
  await started.promise;
  const second = invoke(session, 'counters', 'increment', false);
  const closing = session.close();
  try {
    assert.equal((await invoke(session, 'counters', 'increment', false)).status, 503);
    assert.throws(() => openProduct({ page: f.page, modules: [counters] }, f.directory), DataDirectoryInUseError);
  } finally {
    resume.resolve();
  }
  assert.equal((await first).status, 200);
  assert.equal((await second).status, 200);
  await closing;
  assert.throws(() => finished.get({}), /已.*结束/);
  assert.equal(await data(f.open({ modules: [counters] }), 'counters', 'read'), 2);
});

test('页面保存后后台提交遇到磁盘写满，明确拒绝且重开保留前一版标题和正文', async t => {
  const f = fixture(t);
  const Memo = defineModel('memo', { title: '', body: '' });
  const module = moduleFor('memos', Memo);
  module.operations.save = async (draft, use) => {
    const memos = use(Memo);
    memos.update({}, { title: draft.title });
    await Promise.resolve();
    memos.update({}, { body: draft.body });
  };
  const options = { modules: [module] };
  const limit = limitDatabasePages(t, 32);
  let session = f.open(options);
  limit.restore();
  const seed = await data(session, 'memos', 'create', { title: '旧', body: '原文' });
  const first = invoke(session, 'memos', 'save', { title: '甲', body: '甲的正文' });
  const next = invoke(session, 'memos', 'save', { title: '乙', body: 'x'.repeat(256 * 1024) });
  assert.equal((await first).status, 200);
  const rejected = await next;
  assert.equal(rejected.status, 507);
  assert.match(await rejected.text(), /空间不足/);
  session = f.open(options);
  assert.deepEqual(await data(session, 'memos', 'get', {}), [{ ...seed, title: '甲', body: '甲的正文' }]);
});

test('后台调用能区分会话明确拒绝受理与服务中断', async t => {
  const fromNotes = require('node:module').createRequire(require.resolve('../src/examples/notes'));
  const { callOperation, OperationError } = fromNotes('@rain-noyau/extension-contract/client');
  const session = fixture(t).open({ modules: [notes] });
  await session.close();
  const transport = t.mock.method(globalThis, 'fetch', (url, init) =>
    session.handle(new Request(new URL(url, 'http://product'), init)));
  const save = () => callOperation('notes', 'create', { title: '后台草稿' });
  await assert.rejects(save(), error => error instanceof OperationError && error.status === 503 && error.rejected);
  transport.mock.mockImplementation(() => new Response(null, { status: 503 }));
  await assert.rejects(save(), error => error instanceof OperationError && error.status === 503 && !error.rejected);
});

test('笔记通过业务条件增删改查，重开后按标签和更新时间分页', async t => {
  const f = fixture(t);
  const product = require('../src/examples/notes').createNotesProduct();
  let session = f.open(product);
  const call = (op, input) => data(session, 'notes', op, input);
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const [title, tags] of [['a', ['工作', '计划', '工作']], ['b', ['私人']], ['c', ['工作']], ['d', ['工作']]]) {
    await call('create', { title, body: '正文', tags });
    now++;
  }
  session = f.open(product);
  const list = async filter => (await call('list', filter)).map(note => note.title);
  assert.deepEqual(await list({ tag: '工作', limit: 2 }), ['d', 'c']);
  assert.deepEqual(await list({ tag: '工作', limit: 2, offset: 2 }), ['a']);
  assert.equal(await call('update', { where: { title: 'a' }, changes: { title: '改标题' } }), 1);
  assert.deepEqual(await list({ tag: '工作', limit: 1 }), ['改标题']);
  const [edited] = await call('get', { title: '改标题', body: '正文' });
  assert.deepEqual(edited.tags, ['工作', '计划']);
  assert.equal((await invoke(session, 'notes', 'update', { where: {}, changes: { body: '无效', tags: [7] } })).status, 400);
  assert.deepEqual(await call('get', { body: '无效' }), []);
  assert.equal(await call('remove', { tags: { contains: '工作' } }), 3);
  assert.deepEqual(await list({}), ['b']);
  assert.equal((await invoke(session, 'notes', 'list', { limit: 0 })).status, 400);
  await session.close();
  const db = new DatabaseSync(join(f.directory, 'noyau.sqlite'), { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all();
    assert.deepEqual(tables.map(t => t.name), [
      'delivery:state', 'delivery:state:queued:links', 'delivery:state:queued:values',
      'notes:note', 'notes:note:attachments:links', 'notes:note:attachments:values',
      'notes:note:tags:links', 'notes:note:tags:values',
      'theme:selection',
    ]);
    const columns = db.prepare("SELECT name FROM pragma_table_info('notes:note')").all();
    assert.deepEqual(columns.map(column => column.name), ['id', 'title', 'body', 'updatedAt']);
  } finally { db.close(); }
});

test('业务唯一键拒绝孤立代理项，不能误匹配含替换字符的原记录', async t => {
  const session = fixture(t).open({ modules: [catalog] });
  const fields = { work: '星空🌌', season: 1, slug: 'A\uFFFD' };
  const original = await data(session, 'catalog', 'create', fields);
  for (const slug of ['A\uD800', 'A\uDC00', 'A\u0000B']) {
    for (const [operation, input] of [
      ['upsert', { key: ['slug'], fields: { slug, episode: 7 } }],
      ['insertIgnore', { key: ['slug'], fields: { slug } }],
      ['create', { ...fields, season: 2, slug: 'B' + slug }],
      ['update', { where: { slug }, changes: { episode: 7 } }],
      ['update', { where: { season: 1 }, changes: { work: slug } }],
    ]) {
      const response = await invoke(session, 'catalog', operation, input);
      assert.equal(response.status, 400, operation);
      assert.match(await response.text(), /业务唯一键/);
    }
  }
  assert.deepEqual(await data(session, 'catalog', 'list'), [original]);
});
