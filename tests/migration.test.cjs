const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openProduct } = require('../src/packages/core');
const { check } = require('./fixtures/acceptance.cjs');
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

test('新增业务唯一键有冲突时两步迁移回到 v1，产品保留进度较高的记录后两端沿用其引用', { timeout: 60000 }, async t => {
  const { serve } = require('../src/packages/server');
  const { request } = require('./fixtures/task-host.cjs');
  const { product } = require('./fixtures/key-migration.cjs');
  const { directory, product: { page } } = fixture(t);
  const desktop = version => runHostFixture(electron, 'key-migration.cjs', [directory, page, version]);
  const original = await serve(product(page, 1), directory, 0);
  const records = [];
  try {
    for (const episode of [3, 9]) {
      records.unshift(await request(['series', 'save', { work: '旧名称', season: 1, slug: 'old-' + episode, episode }], original.url));
    }
  } finally { await original.close(); }

  await assert.rejects(serve(product(page, 3, false), directory, 0), /业务唯一键冲突.*series:season.*已恢复.*v1/);
  const restored = (await desktop('1')).records;
  assert.deepEqual(restored, records);
  const expected = [{ ...records[0], work: '星空', slug: 'star-1' }];
  const migrated = await serve(product(page, 3), directory, 0, { retryMigration: true });
  try {
    assert.deepEqual(await request(['series'], migrated.url), expected);
    await assert.rejects(request(['series', 'save', { work: '星空', season: 1, slug: 'another' }], migrated.url), /业务唯一键冲突/);
  } finally { await migrated.close(); }
  const reopened = await desktop('3');
  assert.deepEqual(reopened.records, expected);
  assert.match(reopened.conflict, /业务唯一键冲突/);
  t.diagnostic(JSON.stringify({ restored, migrated: reopened.records, conflict: reopened.conflict }));
});

test('迁移步骤用未声明业务唯一键的旧模型读取时，仍受已有约束保护', async t => {
  const { serve } = require('../src/packages/server');
  const { defineModel } = require('../src/packages/extension-contract');
  const { request } = require('./fixtures/task-host.cjs');
  const { product } = require('./fixtures/key-migration.cjs');
  const { directory, product: { page } } = fixture(t);
  const current = { page, modules: product(page, 3).modules };
  const server = await serve(current, directory, 0);
  try {
    for (const season of [1, 2]) {
      await request(['series', 'save', { work: '星空', season, slug: 'star-' + season }], server.url);
    }
  } finally { await server.close(); }
  const Legacy = defineModel('season', { work: '', season: 0, episode: 0, slug: '' });
  const migration = { version: 2, steps: {
    1(_, use) {
      const seasons = use('series', Legacy);
      seasons.update({ season: 2 }, { slug: 'star-1' });
      seasons.remove({ season: 1 });
    },
  }, validate() {} };
  assert.throws(() => openProduct({ ...current, migration }, directory).close(), /业务唯一键冲突.*已恢复.*v1/);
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

test('清缓存后停用任务和主题，迁移及自动恢复中先后强退，两端仍能读回 v1', { timeout: 120000 }, async t => {
  for (const [owner, other] of [[process.execPath, electron], [electron, process.execPath]]) {
    for (const [crash, restore, next] of [['第二步中', '清理副本中', owner], ['安装中', '还原文件中', other]]) {
      const { directory, product } = fixture(t);
      fs.writeFileSync(join(directory, '附件'), Buffer.from([0, 255, 80, 128]));
      fs.writeFileSync(join(directory, '设置'), '夜间模式');
      fs.mkdirSync(join(directory, '未分类'));
      fs.writeFileSync(join(directory, '未分类', '原图'), Buffer.from([1, 0, 255]));
      const run = (host, mode, kill) => runHostFixture(host, 'migration-host.cjs', [directory, product.page, mode], kill);
      const { id, before, removed, after } = await run(owner, '清缓存');
      assert.ok(id);
      const expected = {
        notes: ['已保存正文'], tasks: [{ id, name: '旧扩展任务', status: 'pending' }], theme: 'dark',
        attachment: [0, 255, 80, 128], setting: '夜间模式', unclassified: [1, 0, 255], thumbnails: [],
      };
      const original = { ...expected, thumbnails: ['缩略图'] };
      assert.deepEqual(before, original);
      assert.equal(removed, 1);
      assert.deepEqual(after, expected);
      assert.deepEqual(await run(owner, crash, true), { interrupted: crash });
      assert.deepEqual(await run(next, restore, true), { interrupted: restore });
      assert.match((await run(next, '读取失败报告')).message, /迁移中断.*已恢复.*v1/);
      const host = owner === electron ? 'desktop' : 'server';
      check(t, `migration/${host}/${crash}`, {
        before: original, removed: 1, after: expected, restored: expected,
      }, { before, removed, after, restored: await run(other, '核对') });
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
