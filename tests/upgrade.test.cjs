const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { bindProductDirectory, openProduct } = require('../src/packages/core');
const { serve } = require('../src/packages/server');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { install } = require('./fixtures/upgrade-program.cjs');
const { check } = require('./fixtures/acceptance.cjs');

function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'noyau-upgrade-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const page = join(root, 'page');
  fs.mkdirSync(page);
  fs.writeFileSync(join(page, 'index.html'), '笔记');
  return { root, page, directory: join(root, '资料') };
}

test('图形入口直接打开当前程序时仍绑定原资料目录，不能换目录或重建丢失的目录', t => {
  const { root, directory } = fixture(t);
  const app = join(root, 'app');
  fs.mkdirSync(app);
  assert.equal(bindProductDirectory(app, directory), directory);
  assert.equal(bindProductDirectory(app, join(directory, '..', '资料')), directory);
  assert.throws(() => bindProductDirectory(app, root), /分别存放/);
  assert.throws(() => bindProductDirectory(app, join(root, 'page')), /原资料目录/);
  fs.renameSync(directory, join(root, '移走'));
  assert.throws(() => bindProductDirectory(app, directory), { code: 'ENOENT' });
  assert.equal(fs.existsSync(directory), false);
});

test('资料版本相同也须暂停写入和后台任务，未从本机接口读回不能确认升级成功', async t => {
  const { page, directory } = fixture(t);
  const calls = [];
  const product = { page, modules: [{
    id: 'notes', operations: { save() { calls.push('保存'); } },
    async background() { calls.push('任务'); },
  }] };
  await (await serve({ page, modules: [] }, directory, 0)).close();
  await assert.rejects(serve(product, directory, 0, { async confirmUpgrade(url) {
    const response = await fetch(url + '/api/modules/notes/save', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null',
    });
    assert.equal(response.status, 503);
  } }), /读回/);
  assert.deepEqual(calls, []);
});

function installation(t, host) {
  const { root, directory } = fixture(t);
  const current = join(root, 'app', 'current');
  install(current, '1.0');
  return { root, directory, run: (mode, interrupt) =>
    runHostFixture(process.execPath, 'upgrade-launch.cjs', [root, host, mode], interrupt) };
}

test('旧程序和候选程序退出后文件短暂占用，释放后应继续完成升级', async t => {
  const app = installation(t, process.execPath);
  await app.run('保存');
  assert.equal((await app.run('短暂占用程序')).version, '2.0');
});

test('新版拒绝就绪时，更新包缓存被占用也能恢复旧版并提供服务', async t => {
  const app = installation(t, process.execPath);
  await app.run('保存');
  const { report, ...restored } = await app.run('缓存占用');
  assert.match(report, /首次启动.*已恢复程序/);
  assert.deepEqual(restored, { version: '1.0', notes: ['升级前'] });
});

test('自行切换程序的宿主已经读回资料，仍须由产品确认就绪', async t => {
  const { page, directory } = fixture(t);
  const product = { page, modules: [{ id: 'notes', observable: ['read'], operations: { read() { return []; } } }] };
  openProduct(product, directory).close();
  const session = openProduct(product, directory, { upgrading: true });
  try {
    const result = await session.handle(new Request('http://product/api/modules/notes/read'));
    assert.equal(result.status, 200);
    await assert.rejects(session.startHost({ active: () => true }), /确认就绪/);
  } finally { await session.close(); }
});

for (const [name, host] of [['Server', process.execPath], ['桌面', electron]]) {
  test(name + ' 首次启动读回原目录中的笔记，产品确认后才放行保存和任务，重开沿用新版', async t => {
    const app = installation(t, host);
    assert.deepEqual(await app.run('保存'), { version: '1.0', notes: ['升级前'] });
    assert.deepEqual(await app.run('升级'), { version: '2.0', notes: ['新版保存', '迁移后'], confirmed: true });
    assert.deepEqual(await app.run('重开'), { version: '2.0', notes: ['新版保存', '迁移后'] });
  });

  test(name + ' 产品未确认就绪或提前退出时自动恢复旧程序和资料，报告一次并等待用户重试', async t => {
    for (const mode of ['拒绝', '提前退出']) {
      const app = installation(t, host);
      await app.run('保存');
      const failed = await app.run(mode);
      assert.equal(failed.version, '1.0');
      assert.deepEqual(failed.notes, ['升级前']);
      assert.match(failed.report, /首次启动.*1\.0.*资料.*v1/);
      assert.ok(failed.report.includes(app.directory));
      assert.deepEqual(await app.run('重开'), { version: '1.0', notes: ['升级前'] });
      assert.equal((await app.run('升级')).version, '2.0');
    }
  });

  test(name + ' 只对迁移完成后的首次启动计时，进程阻塞超过产品声明时限也会回档', async t => {
    const app = installation(t, host);
    await app.run('保存');
    const blocked = await app.run('迁移前阻塞');
    assert.equal(blocked.version, '1.0');
    assert.match(blocked.report, /资料迁移.*超时/);
    const failed = await app.run('超时');
    assert.equal(failed.version, '1.0');
    assert.match(failed.report, /首次启动.*超时/);
    assert.equal((await app.run('慢迁移')).version, '2.0');
  });

  test(name + ' 无需迁移时从启动候选进程起计时，包括运行端就绪前的阻塞', async t => {
    const app = installation(t, host);
    await app.run('保存');
    const failed = await app.run('启动前超时');
    assert.equal(failed.version, '1.0');
    assert.match(failed.report, /首次启动.*超时/);
    assert.deepEqual(failed.notes, ['升级前']);
    const missing = await app.run('缺少可执行文件');
    assert.equal(missing.version, '1.0');
    assert.match(missing.report, /首次启动.*ENOENT/);
  });

  test(name + ' 原目录能正常读到空结果可升级，原资料库丢失时不能以默认空值确认', async t => {
    const fresh = installation(t, host);
    fs.mkdirSync(fresh.directory);
    assert.deepEqual(await fresh.run('空资料'), { version: '2.0', notes: ['新版保存'], confirmed: true });
    const app = installation(t, host);
    assert.deepEqual(await app.run('重开'), { version: '1.0', notes: [] });
    const failed = await app.run('缺少原库');
    assert.equal(failed.version, '1.0');
    assert.match(failed.report, /资料迁移/);
    assert.deepEqual(await app.run('空资料'), { version: '2.0', notes: ['新版保存'], confirmed: true });
  });

  test(name + ' 候选程序漏传升级标识时不能以普通启动绕过确认', async t => {
    const app = installation(t, host);
    await app.run('保存');
    const failed = await app.run('漏传标识');
    assert.equal(failed.version, '1.0');
    assert.deepEqual(failed.notes, ['升级前']);
    assert.match(failed.report, /资料迁移/);
  });

  test(name + ' 产品确认就绪后同时提交笔记、选择主题和触发到期任务，按升级成功记录回档或放行', async t => {
    const app = installation(t, host);
    const runtime = host === electron ? 'desktop' : 'server';
    await app.run('保存');
    const blocked = { note: 503, theme: 503, scheduled: false, executions: [] };
    const interrupted = await app.run('确认后中断', true);
    const { report, ...restored } = await app.run('核对升级');
    assert.match(report, /首次启动.*1\.0.*v1/);
    const original = { version: '1.0', notes: ['升级前'], theme: 'light', executions: [] };
    check(t, 'rollback/' + runtime, {
      interrupted: { interrupted: '确认后中断', blocked }, restored: original, reopened: original,
    }, { interrupted, restored, reopened: await app.run('核对升级') });
    const upgraded = await app.run('确认后放行');
    const current = { version: '2.0', notes: ['新版保存', '迁移后'], theme: 'dark', executions: ['2.0'] };
    check(t, 'upgrade/' + runtime, {
      upgraded: { ...current, confirmed: true, blocked }, reopened: current,
    }, { upgraded, reopened: await app.run('核对升级') });
  });

  test(name + ' 下载、程序替换和资料迁移中强退，从原入口恢复配套版本且不自动重试', async t => {
    const app = installation(t, host);
    const another = installation(t, host);
    const saved = await app.run('保存');
    const other = await another.run('另一产品');
    for (const mode of ['下载', '程序替换', '资料迁移']) {
      assert.deepEqual(await app.run(mode, true), { interrupted: mode });
      const { report, ...restored } = await app.run('重开');
      assert.deepEqual(restored, saved);
      assert.ok(report.includes(mode), report);
      assert.deepEqual(await app.run('重开'), saved);
    }
    assert.deepEqual(await another.run('重开'), other);
  });

  test(name + ' 成功后保存再在清理中强退，保留用户安装包和最新笔记，续清历史缓存与回退副本', async t => {
    const app = installation(t, host);
    await app.run('保存');
    const userCopy = join(app.root, 'app', '用户另存.zip');
    fs.writeFileSync(userCopy, '保留');
    const workspace = join(app.root, 'app', '.noyau-upgrade');
    fs.mkdirSync(join(workspace, 'packages'));
    fs.writeFileSync(join(workspace, 'packages', '旧版安装包'), '历史缓存');
    assert.equal((await app.run('清理', true)).confirmed, true);
    assert.deepEqual(await app.run('重开'), { version: '2.0', notes: ['新版保存', '迁移后'] });
    assert.equal(fs.readFileSync(userCopy, 'utf8'), '保留');
    assert.deepEqual(fs.readdirSync(workspace).filter(name => !name.startsWith('.noyau-lock.sqlite')), []);
    assert.deepEqual(fs.readdirSync(app.directory).filter(name => name.startsWith('.noyau-migration-')), []);
  });
}
