const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct } = require('../src/packages/core');
const { notes, tasks } = require('./fixtures/migration-host.cjs');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'noyau-migration-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = join(root, '资料');
  const page = join(root, 'page');
  fs.mkdirSync(page);
  fs.writeFileSync(join(page, 'index.html'), '笔记');
  const product = { page, modules: [] };
  openProduct(product, directory).close();
  fs.writeFileSync(join(directory, '正文'), '第一版');
  return { product, directory, open(migration, options) {
    return openProduct({ ...product, migration }, directory, options);
  } };
}

test('从历史资料依次迁至目标版本，重新打开沿用已验证的资料', t => {
  const f = fixture(t);
  const migration = { version: 3, steps: {
    1(dir) { fs.appendFileSync(join(dir, '正文'), '→二'); },
    2(dir) { fs.appendFileSync(join(dir, '正文'), '→三'); },
  }, validate(dir) { assert.equal(fs.readFileSync(join(dir, '正文'), 'utf8'), '第一版→二→三'); } };
  f.open(migration).close();
  assert.equal(fs.readFileSync(join(f.directory, '正文'), 'utf8'), '第一版→二→三');
  f.open(migration).close();
  assert.deepEqual(fs.readdirSync(f.directory).filter(name => name.startsWith('.noyau-migration-')), []);
  assert.throws(() => f.open(undefined), /v3/);
});

test('目标库校验后仍无法打开时恢复原库，新资料目录直接使用目标版本', t => {
  const f = fixture(t);
  const migration = { version: 2, steps: {
    1(dir) { fs.writeFileSync(join(dir, 'noyau.sqlite'), '无法打开的资料库'); },
  }, validate() {} };
  assert.throws(() => f.open(migration), /已恢复.*v1/);
  f.open(undefined).close();
  assert.equal(fs.readFileSync(join(f.directory, '正文'), 'utf8'), '第一版');
  const fresh = join(f.directory, '..', '新资料');
  openProduct({ ...f.product, migration }, fresh).close();
  assert.throws(() => openProduct(f.product, fresh), /v2/);
});

test('从正式资料目录校验迁移后的附件引用，失效时保留原件', t => {
  const f = fixture(t);
  const migration = { version: 2, steps: {
    1(dir) { fs.writeFileSync(join(dir, '索引'), join(dir, '正文')); },
  }, validate(dir) { fs.readFileSync(fs.readFileSync(join(dir, '索引'), 'utf8')); } };
  assert.throws(() => f.open(migration), /已恢复.*v1/);
  assert.equal(fs.existsSync(join(f.directory, '索引')), false);
  assert.equal(fs.readFileSync(join(f.directory, '正文'), 'utf8'), '第一版');
});

test('两端在迁移及自动恢复中先后强退，原端和接管端都能读回 v1', { timeout: 120000 }, async t => {
  for (const [owner, other] of [[process.execPath, electron], [electron, process.execPath]]) {
    for (const [crash, restore, next] of [['第二步中', '清理副本中', owner], ['安装中', '还原文件中', other]]) {
      const { directory, product } = fixture(t);
      const writing = openProduct({ ...product, modules: [notes, tasks] }, directory);
      async function save(module, name, input) {
        const response = await writing.handle(new Request('http://product/api/modules/' + module + '/' + name, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
        }));
        assert.equal(response.status, 200);
        return (await response.json()).data;
      }
      let id;
      try {
        await save('notes', 'save', '已保存正文');
        id = await save('tasks', 'seed', null);
      } finally { await writing.close(); }
      fs.writeFileSync(join(directory, '附件'), Buffer.from([0, 255, 80, 128]));
      fs.writeFileSync(join(directory, '设置'), '夜间模式');
      fs.mkdirSync(join(directory, '未分类'));
      fs.writeFileSync(join(directory, '未分类', '原文'), '手写草稿');
      const run = (host, mode, kill) => runHostFixture(host, 'migration-host.cjs', [directory, product.page, mode], kill);
      assert.deepEqual(await run(owner, crash, true), { interrupted: crash });
      assert.deepEqual(await run(next, restore, true), { interrupted: restore });
      assert.match((await run(next, '读取失败报告')).message, /迁移中断.*已恢复.*v1/);
      assert.deepEqual(await run(other, '核对'), {
        notes: ['已保存正文'], tasks: [{ id, name: '旧扩展任务', status: 'pending' }],
        attachment: [0, 255, 80, 128], setting: '夜间模式', unclassified: '手写草稿',
      });
    }
  }
});

test('第二步或目标校验失败后报告已恢复的版本，只在明确重试时再迁移', t => {
  const f = fixture(t);
  let attempts = 0;
  let fault = '第二步失败';
  const migration = { version: 3, steps: {
    1(dir) {
      attempts++;
      fs.writeFileSync(join(dir, '正文'), '第二版');
    },
    2(dir) {
      fs.writeFileSync(join(dir, '正文'), '第三版');
      if (fault === '第二步失败') throw new Error(fault);
    },
  }, validate() { if (fault) throw new Error(fault); } };
  assert.throws(() => f.open(migration), /第二步失败.*已恢复.*v1/);
  f.open(undefined).close();
  assert.equal(fs.readFileSync(join(f.directory, '正文'), 'utf8'), '第一版');
  assert.throws(() => f.open(migration), /第二步失败.*已恢复.*v1/);
  assert.equal(attempts, 1);
  fault = '正文校验失败';
  assert.throws(() => f.open(migration, { retryMigration: true }), /正文校验失败.*已恢复.*v1/);
  assert.equal(fs.readFileSync(join(f.directory, '正文'), 'utf8'), '第一版');
  fault = '';
  f.open(migration, { retryMigration: true }).close();
  assert.equal(fs.readFileSync(join(f.directory, '正文'), 'utf8'), '第三版');
});

test('在第一步前发现缺失路径、空间不足和副本内容不符', t => {
  const f = fixture(t);
  let started = false;
  const migration = { version: 3, steps: { 1() { started = true; } }, validate() {} };
  assert.throws(() => f.open(migration), /v2.*v3/);
  migration.steps[2] = () => {};
  assert.throws(() => f.open(migration), /缺少.*已恢复.*v1/);
  const space = t.mock.method(fs, 'statfsSync', () => ({ bsize: 4096n, bavail: 256n }));
  migration.additionalBytes = 2 * 1024 * 1024;
  assert.throws(() => f.open(migration, { retryMigration: true }), /空间不足/);
  space.mock.restore();
  const copy = fs.cpSync;
  const corrupt = t.mock.method(fs, 'cpSync', (from, to, options) => {
    copy(from, to, options);
    if (to.endsWith('正文')) fs.writeFileSync(to, '已损坏');
  });
  assert.throws(() => f.open(migration, { retryMigration: true }), /保护点/);
  corrupt.mock.restore();
  assert.equal(started, false);
  f.open(undefined).close();
  assert.equal(fs.readFileSync(join(f.directory, '正文'), 'utf8'), '第一版');
});

test('随升级迁移保留保护点，未确认时接管回到 v1，确认后沿用 v3', async t => {
  const f = fixture(t);
  const migration = { version: 3, steps: {
    1(dir) { fs.writeFileSync(join(dir, '正文'), '升级后的正文'); },
    2() {},
  }, validate() {} };
  let started = 0;
  let writes = 0;
  const { defineModel } = require('../src/packages/extension-contract');
  const Note = defineModel('note', { body: '' });
  const product = { ...f.product, migration, modules: [{
    id: 'notes', models: [Note], observable: ['read'], operations: {
      create(input, use) { writes++; use(Note).create({ body: input }); },
      read() { return fs.readFileSync(join(f.directory, '正文'), 'utf8'); },
    }, async background() { started++; },
  }] };
  function call(session, name) {
    return session.handle(new Request('http://localhost/api/modules/notes/' + name, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '"保存"',
    }));
  }
  const first = openProduct(product, f.directory, { upgrading: true });
  try {
    assert.equal((await (await call(first, 'read')).json()).data, '升级后的正文');
    assert.equal((await call(first, 'create')).ok, false);
    assert.equal(writes, 0);
    first.startBackground();
    assert.equal(started, 0);
    assert.ok(fs.readdirSync(f.directory).some(name => name.startsWith('.noyau-migration-')));
  } finally { await first.close(); }
  const compatible = f.open(undefined);
  assert.match(compatible.migrationFailure, /已恢复.*v1/);
  await compatible.close();
  assert.equal(fs.readFileSync(join(f.directory, '正文'), 'utf8'), '第一版');
  const next = openProduct(product, f.directory, { upgrading: true, retryMigration: true });
  try {
    next.confirmUpgrade();
    assert.equal((await call(next, 'create')).ok, true);
    next.startBackground();
    await Promise.resolve();
    assert.equal(started, 1);
  } finally { await next.close(); }
  f.open(migration).close();
  assert.equal(fs.readFileSync(join(f.directory, '正文'), 'utf8'), '升级后的正文');
  assert.deepEqual(fs.readdirSync(f.directory).filter(name => name.startsWith('.noyau-migration-')), []);
});

test('内置两端从页面或本机接口确认整次升级，失败后换端显式重试', async t => {
  for (const [first, next] of [[electron, process.execPath], [process.execPath, electron]]) {
    const { directory, product } = fixture(t);
    const run = (host, result) => runHostFixture(host, 'migration-upgrade.cjs', [directory, product.page, result]);
    assert.deepEqual(await run(first, '失败'), { body: '第一版' });
    assert.deepEqual(await run(next, '确认'), { body: '新版正文' });
    assert.throws(() => openProduct(product, directory), /v2/);
  }
  const { directory, product } = fixture(t);
  assert.deepEqual(await runHostFixture(electron, 'migration-upgrade.cjs', [directory, product.page, '协议失败']), { body: '第一版' });
});
