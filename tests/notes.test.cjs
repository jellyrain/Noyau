const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdir, mkdtemp, readdir, rm, symlink } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { createRequire } = require('node:module');
const path = require('node:path');
const { createInterface } = require('node:readline');
const test = require('node:test');
const { promisify } = require('node:util');
const { chromium, _electron: electron } = require('playwright-core');

const examples = path.resolve(__dirname, '../src/examples');
const electronExecutable = createRequire(path.join(examples, 'desktop/package.json'))('electron');
const run = promisify(execFile);

function runDesktopFixture(name, directory) {
  const args = [path.join(__dirname, 'fixtures', name), '--data-dir=' + directory];
  if (process.platform === 'linux') args.unshift('--no-sandbox');
  return run(electronExecutable, args, { timeout: 15000 });
}

async function killAndWait(child, pid = child.pid) {
  const exited = once(child, 'exit');
  process.kill(pid, 'SIGKILL');
  await exited;
}

function checkFrameworkVersions(runtime, t) {
  const fromProduct = createRequire(path.join(examples, runtime, 'package.json'));
  const host = '@rain-noyau/' + runtime;
  const expected = fromProduct('./package.json').dependencies[host].replace(/^workspace:/, '');
  const fromHost = createRequire(fromProduct.resolve(host));
  const fromCore = createRequire(fromHost.resolve('@rain-noyau/core'));
  const fromNotes = createRequire(fromProduct.resolve('@noyau-example/notes'));
  const versions = {
    [host]: fromProduct(host + '/package.json').version,
    core: fromHost('@rain-noyau/core/package.json').version,
    coreContract: fromCore('@rain-noyau/extension-contract/package.json').version,
    productContract: fromNotes('@rain-noyau/extension-contract/package.json').version,
  };
  t.diagnostic(JSON.stringify({ runtime, expected, versions }));
  assert.match(expected, /^\d+\.\d+\.\d+$/);
  for (const actual of Object.values(versions)) assert.equal(actual, expected);
  return expected;
}

async function startServer(directory, ui) {
  const child = spawn(process.execPath, [path.join(examples, 'server'), directory, '0', '--ui=' + ui], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit');
  const output = createInterface({ input: child.stdout });
  try {
    for await (const line of output) {
      if (/^http:\/\/127\.0\.0\.1:\d+$/.test(line)) {
        return { url: line, child, close: async () => { child.kill(); await exited; } };
      }
    }
    throw new Error('独立 Server 在输出本机地址前退出');
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    output.close();
  }
}

async function openServerPage(browser, directory, ui) {
  const server = await startServer(directory, ui);
  try {
    const page = await browser.newPage();
    await page.goto(server.url);
    return { page, crash: () => killAndWait(server.child), close: async () => { await page.close(); await server.close(); } };
  } catch (error) {
    await server.close();
    throw error;
  }
}

async function openDesktopPage(directory, ui) {
  const app = await electron.launch({
    args: [path.join(examples, 'desktop'), '--data-dir=' + directory, '--ui=' + ui],
    executablePath: electronExecutable,
  });
  try {
    const page = await app.firstWindow();
    return { page, close: () => app.close(), async crash() {
      // Windows 的 Playwright 子进程是启动外壳，资料目录由 Electron 主进程持有。
      await killAndWait(app.process(), await app.evaluate(() => process.pid));
    } };
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function save(page, title, body) {
  await page.getByLabel('标题', { exact: true }).fill(title);
  await page.getByLabel('正文').fill(body);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('已保存', { exact: true }).waitFor();
}

async function editAndReopen(runtime, ui, open, t, reopen = open) {
  const expectedVersion = checkFrameworkVersions(runtime, t);
  const directory = await mkdtemp(path.join(tmpdir(), 'noyau-notes-'));
  try {
    const editor = await open(directory);
    try {
      await save(editor.page, '首条笔记', '原文 A');
    } finally {
      await editor.close();
    }
    assert.ok((await readdir(directory)).length, '已保存的内容应写入本次指定的资料目录');

    const reopened = await reopen(directory);
    try {
      await reopened.page.getByText(`Noyau ${expectedVersion}`, { exact: true }).waitFor();
      await reopened.page.goto(new URL('/notes/first', reopened.page.url()).href);
      await reopened.page.getByText(`Noyau ${expectedVersion}`, { exact: true }).waitFor();
      const title = await reopened.page.getByLabel('标题').inputValue();
      const body = await reopened.page.getByLabel('正文').inputValue();
      assert.equal(await reopened.page.getByLabel('正文').evaluate(field => getComputedStyle(field).resize), 'vertical');
      const version = await reopened.page.getByLabel('框架版本').textContent();
      t.diagnostic(JSON.stringify({ platform: process.platform, arch: process.arch, ui, version, title, body }));
      assert.deepEqual({ title, body }, { title: '首条笔记', body: '原文 A' });

      const page = reopened.page;
      await page.getByRole('button', { name: '新建', exact: true }).click();
      await save(page, '首条笔记', '另一条同名笔记');
      const selector = page.getByRole('combobox', { name: '选择笔记' });
      assert.equal(await selector.getByRole('option', { name: '首条笔记', exact: true }).count(), 2);
      await page.getByLabel('正文').fill('只改选中的笔记');
      await page.getByRole('button', { name: '保存', exact: true }).click();
      await page.getByText('已保存', { exact: true }).waitFor();
      page.once('dialog', dialog => dialog.accept());
      await page.getByRole('button', { name: '删除', exact: true }).click();
      await page.getByText('已删除', { exact: true }).waitFor();
      await selector.selectOption({ label: '首条笔记' });
      await page.waitForFunction(() => document.querySelector('textarea')?.value === '原文 A');
    } finally {
      await reopened.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}

for (const ui of ['vue', 'react']) {
  test(`独立 Server 在 ${ui} 本机产品页保存后退出，重开读回标题与正文`, { timeout: 90000 }, async t => {
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
      await editAndReopen('server', ui, directory => openServerPage(browser, directory, ui), t);
    } finally {
      await browser.close();
    }
  });

  test(`桌面 App 在 ${ui} 主窗口保存后退出，重开读回标题与正文`, { timeout: 90000 }, async t => {
    await editAndReopen('desktop', ui, directory => openDesktopPage(directory, ui), t);
  });
}

test('桌面 Vue 保存后，独立 Server 的 React 页面接管同一资料目录并读回笔记', { timeout: 90000 }, async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    await editAndReopen('server', 'react',
      directory => openDesktopPage(directory, 'vue'), t,
      directory => openServerPage(browser, directory, 'react'));
  } finally {
    await browser.close();
  }
});

test('两端报告占用，持有方强制终止后立即换端读回已保存的笔记', { timeout: 90000 }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'noyau-handoff-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const directory = path.join(root, 'data');
  const alias = path.join(root, 'alias');
  await mkdir(directory);
  await symlink(directory, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const busy = '资料目录正在使用，请关闭占用它的实例后重试';

  async function read(page) {
    await page.getByText(/^Noyau \d/).waitFor();
    return [await page.getByLabel('标题', { exact: true }).inputValue(), await page.getByLabel('正文').inputValue()];
  }

  const server = await openServerPage(browser, directory, 'react');
  try {
    await save(server.page, 'Server 保存', '交接测试 A');
    await assert.rejects(runDesktopFixture('desktop-dialog.cjs', alias),
      error => error.code === 1 && error.stdout.split(/\r?\n/).includes(busy));
  } finally {
    await server.crash();
  }

  const desktop = await openDesktopPage(alias, 'vue');
  try {
    assert.deepEqual(await read(desktop.page), ['Server 保存', '交接测试 A']);
    await save(desktop.page, 'App 保存', '交接测试 B');
    await assert.rejects(run(process.execPath, [path.join(examples, 'server'), directory, '0'],
      { timeout: 15000 }), error => error.code === 1 && error.stderr.includes(busy));
  } finally {
    await desktop.crash();
  }

  const reopened = await openServerPage(browser, directory, 'react');
  try {
    assert.deepEqual(await read(reopened.page), ['App 保存', '交接测试 B']);
  } finally {
    await reopened.close();
  }
});

test('桌面连续请求退出仍会完成在途保存，Server 接管后能读回', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'noyau-quit-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  await runDesktopFixture('desktop-quit.cjs', directory);
  const server = await startServer(directory, 'vue');
  try {
    const response = await fetch(server.url + '/api/modules/notes/get', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    });
    const { data } = await response.json();
    assert.deepEqual(data.map(({ title, body }) => [title, body]), [['退出中的笔记', '完整正文']]);
  } finally {
    await server.close();
  }
});
