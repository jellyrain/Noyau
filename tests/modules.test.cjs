const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');
const { openProduct } = require('../src/packages/core');
const { defineModel, InvalidDraft } = require('../src/packages/extension-contract');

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
    save(draft, use) { use(model).save(draft); },
    read(key, use) { return use(model).get(key); },
    list(_, use) { return use(model).find(); },
    async discard(_, use) {
      const items = use(model);
      items.remove('a');
      await Promise.resolve();
      items.save({ id: 'b', title: '部分写入' });
      throw new InvalidDraft('草稿无效');
    },
  } };
}
const notes = moduleFor('notes', Note);
const labels = { ...moduleFor('@example/labels', Label), requires: ['notes'] };

test('模块和扩展可以注册同名模型，异步操作失败后整次回滚', async t => {
  const f = fixture(t);
  const options = { modules: [notes, labels] };
  let session = f.open(options);
  for (const [module, id, title] of [['notes', 'a', '笔记 A'], ['notes', 'b', '笔记 B'], ['@example/labels', 'a', '标签 A']]) {
    assert.equal((await invoke(session, module, 'save', { id, title })).status, 200);
  }
  assert.equal((await invoke(session, 'notes', 'discard')).status, 400);
  session = f.open(options);
  assert.deepEqual((await (await invoke(session, 'notes', 'list')).json()).data,
    [{ id: 'a', title: '笔记 A' }, { id: 'b', title: '笔记 B' }]);
  assert.deepEqual((await (await invoke(session, '@example/labels', 'read', 'a')).json()).data, { id: 'a', title: '标签 A' });
  assert.equal((await invoke(session, 'notes', 'toString')).status, 404);
});

test('缺少依赖、同名模型和非法字段在启动时报告，模型初始化失败整体回滚', t => {
  const f = fixture(t);
  assert.throws(() => f.open({ modules: [notes, notes] }), /重复.*notes/);
  assert.throws(() => f.open({ modules: [labels] }), /依赖.*notes/);
  assert.throws(() => f.open({ modules: [{ ...notes, models: [Note, Label] }] }), /重复.*模型/);
  assert.throws(() => f.open({ modules: [notes, moduleFor('bad', defineModel('item', { ID: '' }))] }), /重复.*字段/);
  const db = new DatabaseSync(join(f.directory, 'noyau.sqlite'));
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table'").get().n, 0);
  } finally { db.close(); }
  f.open({ modules: [notes] });
});

test('操作只能使用本模块的模型，对象字段和筛选值按声明校验', async t => {
  const Project = defineModel('project', { active: false, score: 0, tags: ['默认'] });
  const projects = moduleFor('projects', Project);
  const session = fixture(t).open({ modules: [notes, { ...projects, operations: {
    ...projects.operations,
    foreign(_, use) { return use(Note).get('a'); },
    find(options, use) { return use(Project).find(options); },
    remove(id, use) { use(Project).remove(id); },
  } }] });
  const call = (op, value) => invoke(session, 'projects', op, value);
  await assert.rejects(call('foreign'), /未注册模型/);
  assert.equal((await call('save', { id: 'z', active: true })).status, 200);
  assert.equal((await call('save', { id: 'z', score: 4.5 })).status, 200);
  assert.equal((await call('save', { id: 'z', active: 'true' })).status, 400);
  assert.equal((await call('save', { id: 'z', typo: 7 })).status, 400);
  assert.equal((await call('find', { orderBy: { unknown: 'asc' } })).status, 400);
  assert.equal((await call('find', { where: { tags: 7 } })).status, 400);
  assert.deepEqual((await (await call('find', { where: { active: true, score: 4.5 } })).json()).data,
    [{ id: 'z', active: true, score: 4.5, tags: ['默认'] }]);
  assert.equal((await call('save', { id: 'a', tags: ['b', 'a', 'b'] })).status, 200);
  assert.deepEqual((await (await call('read', 'a')).json()).data.tags, ['b', 'a', 'b']);
  assert.equal((await call('remove', 'a')).status, 200);
  assert.deepEqual((await (await call('find', { where: { tags: { contains: 'a' } } })).json()).data, []);
});

test('同一业务操作可以保存多个模型，失败时一起回滚', async t => {
  const Task = defineModel('task', { title: '', labels: [] });
  const Project = defineModel('project', { title: '' });
  const module = { id: 'planning', models: [Project, Task], operations: {
    rename(title, use) {
      use(Project).save({ id: 'first', title });
      use(Task).save({ id: 'first', title, labels: [title] });
      if (!title) throw new InvalidDraft('需要标题');
    },
    current(_, use) { return [use(Project).get('first'), use(Task).get('first')]; },
  } };
  const f = fixture(t);
  const options = { modules: [module] };
  const session = f.open(options);
  assert.equal((await invoke(session, 'planning', 'rename', '计划')).status, 200);
  assert.equal((await invoke(session, 'planning', 'rename', '')).status, 400);
  const read = await invoke(f.open(options), 'planning', 'current');
  assert.deepEqual((await read.json()).data, [
    { id: 'first', title: '计划' }, { id: 'first', title: '计划', labels: ['计划'] },
  ]);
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
        const current = counts.get('total')?.value ?? 0;
        if (wait) {
          started.resolve();
          await resume.promise;
        }
        counts.save({ id: 'total', value: current + 1 });
        finished = counts;
      },
      read(_, use) { return use(Counter).get('total')?.value; },
    },
  };
  const session = f.open({ modules: [counters] });
  const first = invoke(session, 'counters', 'increment', true);
  await started.promise;
  const second = invoke(session, 'counters', 'increment', false);
  const closing = session.close();
  resume.resolve();
  assert.equal((await first).status, 200);
  assert.equal((await second).status, 200);
  await closing;
  assert.throws(() => finished.get('total'), /已.*结束/);
  const reopened = f.open({ modules: [counters] });
  assert.equal((await (await invoke(reopened, 'counters', 'read')).json()).data, 2);
});

test('笔记按标签和更新时间分页，重开后保留关联和独立表列', async t => {
  const f = fixture(t);
  const product = require('../src/examples/notes').createNotesProduct();
  let session = f.open(product);
  const call = (op, input) => invoke(session, 'notes', op, input);
  async function data(op, input) {
    const response = await call(op, input);
    assert.equal(response.status, 200);
    return (await response.json()).data;
  }
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const [id, tags] of [['a', ['工作', '计划', '工作']], ['b', ['私人']], ['c', ['工作']], ['d', ['工作']]]) {
    await data('save', { id, title: id, body: '正文', tags });
    if (id !== 'c') now++;
  }
  session = f.open(product);
  const list = async filter => (await data('list', filter)).map(note => note.id);
  assert.deepEqual(await list({ tag: '工作', limit: 2 }), ['c', 'd']);
  assert.deepEqual(await list({ tag: '工作', limit: 2, offset: 2 }), ['a']);
  assert.deepEqual(await list(null), ['c', 'd', 'b', 'a']);
  await data('save', { id: 'a', title: '改标题', body: '正文' });
  assert.deepEqual(await list({ tag: '工作', limit: 1 }), ['a']);
  assert.deepEqual((await data('read', 'a')).tags, ['工作', '计划']);
  assert.equal((await call('save', { id: 'a', title: '无效', body: '', tags: [7] })).status, 400);
  assert.deepEqual(await data('read', 'a'), { title: '改标题', body: '正文', tags: ['工作', '计划'] });
  await data('save', { id: 'a', title: '改标题', body: '', tags: [] });
  assert.deepEqual(await list({ tag: '工作' }), ['c', 'd']);
  assert.equal((await call('list', { limit: 0 })).status, 400);
  await session.close();
  const db = new DatabaseSync(join(f.directory, 'noyau.sqlite'), { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all();
    assert.deepEqual(tables.map(t => t.name), ['notes:note', 'notes:note:tags:links', 'notes:note:tags:values']);
    const columns = db.prepare("SELECT name FROM pragma_table_info('notes:note')").all();
    assert.deepEqual(columns.map(column => column.name), ['id', 'title', 'body', 'updatedAt']);
  } finally { db.close(); }
});
