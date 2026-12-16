const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdir, mkdtemp, rm, symlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { electron, runHostFixture } = require('./fixtures/run-host.cjs');
const { DataDirectoryInUseError } = require('../src/packages/core');
const { openTaskHost } = require('./fixtures/task-host.cjs');
const { trayProduct } = require('./fixtures/tray-product.cjs');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'noyau-tray-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const directory = join(root, '资料');
  const page = join(root, 'page');
  await mkdir(page);
  await writeFile(join(page, 'index.html'), '<!doctype html><input>');
  await mkdir(directory);
  await mkdir(join(root, 'runtime'));
  await symlink(directory, join(root, 'alias'), 'junction');
  return { directory, page };
}

test('未启用后台驻留时，关闭主窗口仍会退出桌面 App', async t => {
  const { directory, page } = await fixture(t);
  const result = await runHostFixture(electron, 'desktop-tray.cjs', [directory, page, 'close']);
  assert.equal(result.closed, true);
});

test('桌面 App 关闭主窗口后驻留，从产品的托盘菜单恢复原页面再退出', async t => {
  const { directory, page } = await fixture(t);
  const result = await runHostFixture(electron, 'desktop-tray.cjs', [directory, page, 'menu']);
  assert.equal(result.draft, '未保存的笔记');
});

test('不同资料目录可分别启动，使用原目录的别名再次启动会唤回原窗口', async t => {
  const { directory, page } = await fixture(t);
  const result = await runHostFixture(electron, 'desktop-tray.cjs', [directory, page, 'restart']);
  assert.equal(result.draft, '未保存的笔记');
});

test('后台驻留唤醒后照常执行任务，退出时停止受理、等在途写入完成后交给独立 Server', { timeout: 30000 }, async t => {
  const { directory, page } = await fixture(t);
  const alias = join(directory, '..', 'alias');
  const args = [join(__dirname, 'fixtures/desktop-tray.cjs'), directory, page, 'drain'];
  if (process.platform === 'linux') args.unshift('--no-sandbox');
  const desktop = spawn(electron, args, { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const exited = once(desktop, 'exit');

  const product = trayProduct(page);
  let id;
  try {
    [{ id }] = await once(desktop, 'message', { signal: t.signal });
    for (const path of [directory, alias]) {
      await assert.rejects(openTaskHost(product, path), DataDirectoryInUseError);
    }
    const draining = once(desktop, 'message', { signal: t.signal });
    desktop.send('退出');
    assert.deepEqual((await draining)[0], { draining: true });
    await assert.rejects(openTaskHost(product, directory), DataDirectoryInUseError);
    desktop.send('完成写入');
    assert.equal((await exited)[0], 0);
  } finally {
    if (desktop.exitCode === null) desktop.kill();
    await exited;
  }
  const server = await openTaskHost(product, alias);
  try {
    const tasks = await server.read('tasks');
    const notes = await server.read('notes');
    t.diagnostic(JSON.stringify({ tasks, notes }));
    assert.deepEqual(tasks, [{ id, name: 'check', status: 'completed' }]);
    assert.deepEqual(notes.map(({ task, text }) => [task, text]), [[id, '有更新']]);
  } finally { await server.close(); }
});
