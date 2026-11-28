const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct } = require('../src/packages/core');
const { InvalidDraft } = require('../src/packages/extension-contract');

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

const notes = {
  id: 'notes',
  operations: {
    save({ id, title }, store) { store.set(id, { title }); },
    read(id, store) { return store.get(id) ?? null; },
    list(_, store) { return store.entries(); },
    async discard(_, store) {
      store.delete('a');
      await Promise.resolve();
      store.set('b', { title: '部分写入' });
      throw new InvalidDraft('草稿无效');
    },
  },
};
const labels = { ...notes, id: '@example/labels', requires: ['notes'] };

test('模块和扩展可以同名操作、同名字段，逐条保存并在重开后读取', async t => {
  const f = fixture(t);
  const options = { modules: [notes, labels] };
  let session = f.open(options);
  for (const [module, id, title] of [['notes', 'a', '笔记 A'], ['notes', 'b', '笔记 B'], ['@example/labels', 'a', '标签 A']]) {
    assert.equal((await invoke(session, module, 'save', { id, title })).status, 200);
  }
  assert.equal((await invoke(session, 'notes', 'discard')).status, 400);
  session = f.open(options);
  assert.deepEqual((await (await invoke(session, 'notes', 'list')).json()).data,
    [['a', { title: '笔记 A' }], ['b', { title: '笔记 B' }]]);
  assert.deepEqual((await (await invoke(session, '@example/labels', 'read', 'a')).json()).data, { title: '标签 A' });
  assert.equal((await invoke(session, 'notes', 'toString')).status, 404);
});

test('重复模块标识和缺少的扩展依赖在加载产品入口时报告', t => {
  const f = fixture(t);
  assert.throws(() => f.open({ modules: [notes, notes] }), /重复.*notes/);
  assert.throws(() => f.open({ modules: [labels] }), /依赖.*notes/);
});

test('并发操作依次读到前一次提交，关闭资料目录会等待已受理的操作', async t => {
  const f = fixture(t);
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let finishedStore;
  const counters = {
    id: 'counters',
    operations: {
      async increment(wait, store) {
        const current = store.get('count') ?? 0;
        if (wait) {
          started.resolve();
          await resume.promise;
        }
        store.set('count', current + 1);
        finishedStore = store;
      },
      read(_, store) { return store.get('count'); },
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
  assert.throws(() => finishedStore.set('count', 99), /已.*结束/);
  const reopened = f.open({ modules: [counters] });
  assert.equal((await (await invoke(reopened, 'counters', 'read')).json()).data, 2);
});
