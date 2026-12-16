const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { createRequire } = require('node:module');
const path = require('node:path');
const { createInterface } = require('node:readline');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { chromium, _electron: electron } = require('playwright-core');
const { limitDatabasePages } = require('./fixtures/limited-storage.cjs');
const { check } = require('./fixtures/acceptance.cjs');

const examples = path.resolve(__dirname, '../src/examples');
const fromServer = createRequire(path.join(examples, 'server/package.json'));
const electronExecutable = createRequire(path.join(examples, 'desktop/package.json'))('electron');
const run = promisify(execFile);
const directoryBusy = '资料目录正在使用，请关闭占用它的实例后重试';

function runDesktopFixture(name, directory) {
  const args = [path.join(__dirname, 'fixtures', name), '--data-dir=' + directory];
  if (process.platform === 'linux') args.unshift('--no-sandbox');
  return run(electronExecutable, args, { timeout: 15000 });
}

async function expectBusy(launch, stream) {
  let message;
  await assert.rejects(launch, error => {
    message = error[stream]?.split(/\r?\n/).find(line => line.includes(directoryBusy))?.replace(/^\w*Error: /, '');
    return error.code === 1 && message === directoryBusy;
  });
  return message;
}

function expectDesktopBusy(directory) {
  return expectBusy(runDesktopFixture('desktop-dialog.cjs', directory), 'stdout');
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
    transfer: fromNotes('@rain-noyau/transfer/package.json').version,
    theme: fromNotes('@rain-noyau/theme/package.json').version,
  };
  t.diagnostic(JSON.stringify({ runtime, expected, versions }));
  assert.match(expected, /^\d+\.\d+\.\d+$/);
  for (const actual of Object.values(versions)) assert.equal(actual, expected);
  return expected;
}

async function startServer(directory, ui, extraArgs = []) {
  const child = spawn(process.execPath, [path.join(examples, 'server'), directory, '0', '--ui=' + ui, ...extraArgs], {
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

async function openServerPage(browser, directory, ui, extraArgs) {
  const server = await startServer(directory, ui, extraArgs);
  try {
    const page = await browser.newPage();
    await page.goto(server.url);
    return { page, crash: () => killAndWait(server.child), close: async () => { await page.close(); await server.close(); } };
  } catch (error) {
    await server.close();
    throw error;
  }
}

async function openDesktopPage(directory, ui, extraArgs = []) {
  const app = await electron.launch({
    args: [path.join(examples, 'desktop'), '--data-dir=' + directory, '--ui=' + ui, ...extraArgs],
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

test('两端导出后向好友和群发送提醒，换端读回回执和失败原因', { timeout: 90000 }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'noyau-onebot-handoff-'));
  const directory = path.join(root, 'notes');
  const requests = [];
  let reject = false;
  const service = createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) body += chunk;
    requests.push([req.url, JSON.parse(body)]);
    if (!reject) res.end(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: requests.length } }));
    else if (req.url === '/send_private_msg') res.writeHead(403).end();
    else req.socket.destroy();
  });
  let editor, browser;
  t.after(async () => {
    await editor?.close();
    await browser?.close();
    await new Promise(resolve => service.close(resolve));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  const config = path.join(root, 'onebot.json');
  await writeFile(config, JSON.stringify({ baseUrl: 'http://127.0.0.1:' + service.address().port, user_id: 123, group_id: 456 }));
  const args = ['--onebot-config=' + config];
  const exportNotes = page => page.getByRole('button', { name: '导出到文件' }).click();
  const accepted = (page, id) => page.getByText(new RegExp('渠道已接受.*message_id=' + id + '$')).waitFor();
  editor = await openDesktopPage(directory, 'vue', args);
  await save(editor.page, 'OneBot 验收', '用于核对导出');
  await exportNotes(editor.page);
  await editor.page.getByText('所选导出标记需要口令').waitFor();
  assert.deepEqual(requests, []);
  await editor.page.getByLabel('设置', { exact: true }).uncheck();
  await exportNotes(editor.page);
  await accepted(editor.page, 2);
  assert.match(await readFile(directory + '.noyau-export.jsonl', 'utf8'), /OneBot 验收/);
  await editor.close();
  editor = undefined;

  browser = await chromium.launch({ channel: 'chrome' });
  editor = await openServerPage(browser, directory, 'react', args);
  await accepted(editor.page, 1);
  await accepted(editor.page, 2);
  assert.equal(requests.length, 2);
  await editor.page.getByLabel('设置', { exact: true }).uncheck();
  await exportNotes(editor.page);
  await accepted(editor.page, 4);
  assert.deepEqual(requests.map(([url, body]) => [url, body.user_id ?? body.group_id]), [
    ['/send_private_msg', 123], ['/send_group_msg', 456], ['/send_private_msg', 123], ['/send_group_msg', 456],
  ]);
  const messages = requests.map(([, body]) => body.message);
  assert.equal(new Set(messages).size, 4);
  assert.match(messages[0], /桌面 App.*导出/);
  assert.match(messages[2], /独立 Server.*导出/);
  for (const id of [3, 4]) {
    const line = editor.page.getByRole('listitem').filter({ hasText: messages[id - 1] });
    assert.match(await line.innerText({ timeout: 2000 }), new RegExp('message_id=' + id + '$'));
  }
  reject = true;
  await exportNotes(editor.page);
  await editor.page.getByText(/发送失败.*403/).waitFor();
  await editor.page.getByText(/结果待确认.*OneBot/).waitFor();
  await editor.page.getByText('已导出 1 条记录', { exact: true }).waitFor();
  await editor.close();
  editor = undefined;

  editor = await openDesktopPage(directory, 'vue', args);
  await editor.page.getByText(/发送失败.*403/).waitFor();
  await editor.page.getByText(/结果待确认.*OneBot/).waitFor();
  for (const id of [1, 2, 3, 4]) await accepted(editor.page, id);
  assert.equal(requests.length, 6);
});

test('主题选择在成功回执后确认，强退换端和新开、重连的产品页沿用已保存的样式', { timeout: 60000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'noyau-theme-handoff-'));
  let desktop, server, browser;
  t.after(async () => {
    await browser?.close();
    await server?.close();
    await desktop?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  async function appearance(page) {
    await page.getByRole('button', { name: '外观', exact: true }).click();
    return page.getByRole('dialog', { name: '主题' });
  }
  async function colors(page, id) {
    await page.waitForFunction(id => document.documentElement.dataset.theme === id, id);
    return page.evaluate(() => ['textarea', 'nav button', 'dialog'].map(selector =>
      getComputedStyle(document.querySelector(selector)).backgroundColor));
  }
  desktop = await openDesktopPage(directory, 'vue');
  const picker = await appearance(desktop.page);
  const light = await colors(desktop.page, 'light');
  await picker.getByLabel('深色').check();
  await picker.getByText('主题选择已保存').waitFor();
  const dark = await colors(desktop.page, 'dark');
  dark.forEach((color, i) => assert.notEqual(color, light[i]));
  await desktop.crash();
  desktop = undefined;

  server = await startServer(directory, 'react');
  browser = await chromium.launch({ channel: 'chrome' });
  const first = await browser.newPage({ colorScheme: 'light' });
  const second = await browser.newPage();
  await Promise.all([first.goto(server.url), second.goto(server.url)]);
  const firstPicker = await appearance(first);
  assert.deepEqual(await colors(first, 'dark'), dark);
  await colors(second, 'dark');

  const offline = await browser.newPage();
  const disconnected = Promise.withResolvers();
  await offline.route('**/api/modules/theme/current?since=*', async route => {
    await route.abort('internetdisconnected');
    disconnected.resolve();
  });
  await offline.goto(server.url);
  await colors(offline, 'dark');
  await disconnected.promise;
  await offline.context().setOffline(true);
  await offline.unroute('**/api/modules/theme/current?since=*');
  const release = Promise.withResolvers();
  t.after(() => release.resolve());
  await first.route('**/api/modules/theme/select', async route => {
    const response = await route.fetch();
    await release.promise;
    await route.fulfill({ response });
  });
  await firstPicker.getByLabel('护眼').check();
  const eyeCare = await colors(second, 'eye-care');
  eyeCare.forEach((color, i) => assert.notEqual(color, dark[i]));
  assert.equal(await firstPicker.getByText('主题选择已保存').count(), 0);
  release.resolve();
  await firstPicker.getByText('主题选择已保存').waitFor();
  assert.equal(await offline.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await offline.context().setOffline(false);
  assert.deepEqual(await colors(offline, 'eye-care'), eyeCare);
  const fresh = await browser.newPage();
  await fresh.goto(server.url);
  assert.deepEqual(await colors(fresh, 'eye-care'), eyeCare);
  const secondPicker = await appearance(second);
  await secondPicker.getByLabel('浅色').check();
  await colors(first, 'light');
  await secondPicker.getByLabel('护眼').check();
  await colors(first, 'eye-care');
  assert.equal(await firstPicker.getByText('主题选择已保存').count(), 0);
  await killAndWait(server.child);
  server = undefined;
  desktop = await openDesktopPage(directory, 'vue');
  await appearance(desktop.page);
  assert.deepEqual(await colors(desktop.page, 'eye-care'), eyeCare);
});

async function interceptSaveReceipts(page, receive) {
  await page.exposeFunction('receiveSaveReceipt', receive);
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = async (...args) => {
      const response = await send(...args);
      const operation = String(args[0]).split('/').pop();
      if (operation === 'save') {
        await window.receiveSaveReceipt(JSON.parse(args[1].body).target, response.status);
      }
      return response;
    };
  });
}

test('甲的创建回执只确认甲，等待期间提交的乙更新同一条笔记', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'noyau-revisions-'));
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const received = Promise.withResolvers();
  let browser, editor;
  t.after(async () => {
    first.resolve();
    second.resolve();
    await editor?.close();
    await browser?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  browser = await chromium.launch({ channel: 'chrome' });
  editor = await openServerPage(browser, directory, 'react');
  const { page } = editor;
  await interceptSaveReceipts(page, async target => {
    if (target === null) return first.promise;
    received.resolve();
    return second.promise;
  });
  const title = page.getByLabel('标题', { exact: true });
  const body = page.getByLabel('正文');
  const submit = page.getByRole('button', { name: '保存', exact: true });
  await title.fill('甲');
  await body.fill('甲的正文');
  await submit.click();
  await title.fill('乙');
  await body.fill('乙的正文');
  await page.getByText('有未保存的修改', { exact: true }).waitFor();
  assert.equal(await submit.isEnabled(), true);
  await submit.click();
  await page.getByText('正在保存…', { exact: true }).waitFor();
  first.resolve();
  await received.promise;
  assert.equal(await page.locator('output').textContent(), '正在保存…');
  second.resolve();
  await page.getByText('已保存', { exact: true }).waitFor();
  await page.reload();
  await page.getByText(/^Noyau \d/).waitFor();
  assert.equal(await title.inputValue(), '乙');
  assert.equal(await body.inputValue(), '乙的正文');
  assert.equal(await page.locator('select option').count(), 2);
});

test('桌面创建成功但回执丢失，恢复后重读同一条笔记', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'noyau-lost-receipt-'));
  let editor;
  t.after(async () => {
    await editor?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  editor = await openDesktopPage(directory, 'vue');
  const { page } = editor;
  let writes = 0;
  const lost = Promise.withResolvers();
  await interceptSaveReceipts(page, async (_op, status) => {
    assert.equal(status, 200);
    writes++;
    await lost.promise;
    throw new Error('回执丢失');
  });
  await page.getByLabel('标题', { exact: true }).fill('仅一次');
  await page.getByLabel('正文').fill('完整正文');
  const submit = page.getByRole('button', { name: '保存', exact: true });
  await submit.click();
  await page.getByLabel('正文').fill('后来编辑的草稿');
  lost.resolve();
  await page.getByText(/^保存结果待确认/).waitFor();
  assert.equal(await submit.isDisabled(), true);
  await page.getByRole('button', { name: '重新读取' }).click({ timeout: 2000 });
  const selector = page.getByRole('combobox', { name: '选择笔记' });
  const matches = selector.getByRole('option', { name: '仅一次', exact: true });
  await matches.waitFor({ state: 'attached' });
  assert.equal(await matches.count(), 1);
  await selector.selectOption({ label: '仅一次' });
  await page.getByText('有未保存的修改', { exact: true }).waitFor({ timeout: 2000 });
  assert.equal(await page.getByLabel('正文').inputValue(), '后来编辑的草稿');
  assert.equal(await submit.isEnabled(), true);
  await page.reload();
  await page.getByText(/^Noyau \d/).waitFor();
  assert.equal(await page.getByLabel('正文').inputValue(), '完整正文');
  assert.equal(writes, 1);
});

test('两页分别改标题和正文，后保存的页面读到两项已提交的修改', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'noyau-two-editors-'));
  let browser, editor;
  t.after(async () => {
    await editor?.close();
    await browser?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  browser = await chromium.launch({ channel: 'chrome' });
  editor = await openServerPage(browser, directory, 'react');
  const first = editor.page;
  await save(first, '原标题', '原文');
  const second = await browser.newPage();
  await second.goto(first.url());
  await second.getByText(/^Noyau \d/).waitFor();
  await first.getByLabel('标题', { exact: true }).fill('甲的标题');
  await first.getByRole('button', { name: '保存', exact: true }).click();
  await first.getByText('已保存', { exact: true }).waitFor();
  await second.getByLabel('正文').fill('乙的正文');
  await second.getByRole('button', { name: '保存', exact: true }).click();
  await second.getByText('已保存', { exact: true }).waitFor();
  assert.equal(await second.getByLabel('标题', { exact: true }).inputValue(), '甲的标题');
  await second.reload();
  await second.getByText(/^Noyau \d/).waitFor();
  assert.equal(await second.getByLabel('标题', { exact: true }).inputValue(), '甲的标题');
  assert.equal(await second.getByLabel('正文').inputValue(), '乙的正文');
  await first.getByLabel('标题', { exact: true }).fill('再改标题');
  await first.getByRole('button', { name: '保存', exact: true }).click();
  await first.getByText('已保存', { exact: true }).waitFor();
  let loseNextReceipt = true;
  await interceptSaveReceipts(second, () => {
    if (loseNextReceipt) {
      loseNextReceipt = false;
      throw new Error('回执丢失');
    }
  });
  await second.getByLabel('正文').fill('再改正文');
  await second.getByRole('button', { name: '保存', exact: true }).click();
  await second.getByText(/^保存结果待确认/).waitFor();
  await second.getByRole('button', { name: '重新读取' }).click();
  await second.waitForFunction(() => !document.querySelector('select').disabled);
  assert.equal(await second.getByLabel('标题', { exact: true }).inputValue(), '再改标题');
  assert.equal(await second.getByLabel('正文').inputValue(), '再改正文');
});

test('迟到的回执与重连后的重读都保留后来编辑的草稿', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'noyau-later-draft-'));
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  let editor;
  t.after(async () => {
    first.resolve();
    second.resolve();
    await editor?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  editor = await openDesktopPage(directory, 'vue');
  const { page } = editor;
  await save(page, '原笔记', '原文');
  let writes = 0;
  await interceptSaveReceipts(page, async () => {
    if (++writes === 1) return first.promise;
    await second.promise;
    throw new Error('回执丢失');
  });
  const title = page.getByLabel('标题', { exact: true });
  const submit = page.getByRole('button', { name: '保存', exact: true });
  await title.fill('甲');
  await submit.click();
  await title.fill('乙');
  await title.fill('甲');
  first.resolve();
  await page.waitForFunction(() => !document.querySelector('select').disabled);
  assert.equal(await page.locator('output').textContent(), '有未保存的修改');
  await title.fill('乙');
  await submit.click();
  await title.fill('丙');
  second.resolve();
  await page.getByText(/^保存结果待确认/).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByText('有未保存的修改', { exact: true }).waitFor();
  assert.equal(await title.inputValue(), '丙');
  await page.reload();
  await page.getByText(/^Noyau \d/).waitFor();
  assert.equal(await title.inputValue(), '乙');
  assert.equal(writes, 2);
});

test('页面遇到磁盘写满显示明确失败，重开仍是旧标题和旧正文', { timeout: 30000 }, async t => {
  const { serve } = fromServer('@rain-noyau/server');
  const { createNotesProduct } = require('../src/examples/notes');
  const directory = await mkdtemp(path.join(tmpdir(), 'noyau-storage-full-'));
  let browser, server;
  t.after(async () => {
    await browser?.close();
    await server?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const limit = limitDatabasePages(t, 32);
  server = await serve(createNotesProduct('react'), directory, 0);
  limit.restore();
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage();
  await page.goto(server.url);
  await save(page, '旧标题', '旧正文');
  await page.getByLabel('标题', { exact: true }).fill('新标题');
  await page.getByLabel('正文').fill('x'.repeat(256 * 1024));
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('保存被拒绝：资料目录空间不足', { exact: true }).waitFor();
  await server.close();
  server = await serve(createNotesProduct('react'), directory, 0);
  await page.goto(server.url);
  await page.getByText(/^Noyau \d/).waitFor();
  assert.equal(await page.getByLabel('标题', { exact: true }).inputValue(), '旧标题');
  assert.equal(await page.getByLabel('正文').inputValue(), '旧正文');
});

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
      await page.getByRole('button', { name: '删除', exact: true }).click();
      await page.getByRole('dialog', { name: '删除当前笔记？' }).getByRole('button', { name: '删除' }).click();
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

test('桌面主窗口和本机产品页各自从空目录导入加密包，读回附件并确认整份替换', { timeout: 90000 }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'noyau-note-transfer-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const source = path.join(root, '原始资料');
  const editor = await openServerPage(browser, source, 'vue');
  const bytes = Buffer.from([0, 128, 255, 10]);
  try {
    const [chooser] = await Promise.all([
      editor.page.waitForEvent('filechooser'),
      editor.page.getByLabel('选择附件').click(),
    ]);
    await chooser.setFiles({ name: '附件.bin', mimeType: 'application/octet-stream', buffer: bytes });
    const attachment = editor.page.getByRole('link', { name: '附件 1' });
    assert.equal(await attachment.getAttribute('href'), 'data:application/octet-stream;base64,' + bytes.toString('base64'));
    await save(editor.page, '跨端笔记', '保留正文');
    await editor.page.getByLabel('导入导出口令').fill('跨端试读口令');
    await editor.page.getByRole('button', { name: '导出到文件' }).click();
    await editor.page.getByText('已导出 1 条记录').waitFor();
  } finally { await editor.close(); }
  for (const host of ['desktop', 'server']) {
    const target = path.join(root, host);
    await copyFile(source + '.noyau-export.jsonl', target + '.noyau-export.jsonl');
    const reader = host === 'desktop' ? await openDesktopPage(target, 'vue') : await openServerPage(browser, target, 'react');
    try {
      const { page } = reader;
      await page.getByLabel('导入导出口令').fill('跨端试读口令');
      await page.getByRole('button', { name: '从文件导入' }).click();
      await page.getByRole('combobox', { name: '选择笔记' }).selectOption({ label: '跨端笔记' });
      await page.waitForFunction(() => document.querySelector('textarea')?.value === '保留正文');
      assert.equal(await page.getByLabel('标题', { exact: true }).inputValue(), '跨端笔记');
      const href = await page.getByRole('link', { name: '附件 1' }).getAttribute('href');
      assert.deepEqual(Buffer.from(href.split(',')[1], 'base64'), bytes);
      await save(page, '目标旧标题', '目标旧正文');
      for (const confirmed of [false, true]) {
        await page.getByLabel('导入导出口令').fill('跨端试读口令');
        await page.getByRole('button', { name: '从文件导入' }).click();
        const dialog = page.getByRole('dialog', { name: /整份替换当前资料目录/ });
        assert.match(await dialog.textContent(), /未完成任务/);
        await dialog.getByRole('button', { name: confirmed ? '替换资料' : '取消' }).click();
        await page.getByText(confirmed ? '已导入 1 条记录' : '已取消导入', { exact: true }).waitFor();
        assert.equal(await page.getByLabel('导入导出口令').inputValue(), '');
        await page.waitForFunction(title => document.getElementById('title').value === title, confirmed ? '跨端笔记' : '目标旧标题');
      }
    } finally { await reader.close(); }
  }
});

test('替换中强退，独立 Server 或桌面 App 接管完整资料目录', { timeout: 90000 }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'noyau-interrupted-import-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  for (const [phase, host] of [['暂存中', 'desktop'], ['安装前', 'server'], ['安装后', 'desktop']]) {
    const directory = path.join(root, phase);
    const seed = await openServerPage(browser, directory, 'vue');
    try {
      await save(seed.page, '包内标题', '包内正文');
      await seed.page.getByRole('checkbox', { name: '设置', exact: true }).uncheck();
      await seed.page.getByRole('button', { name: '导出到文件' }).click();
      await seed.page.getByText('已导出 1 条记录').waitFor();
      await save(seed.page, '旧标题', '旧正文');
      await writeFile(path.join(directory, '旧附件'), '旧资料');
    } finally { await seed.close(); }
    const crash = run(process.execPath, [path.join(__dirname, 'fixtures/interrupted-import.cjs'), directory, phase], { timeout: 15000 });
    await assert.rejects(crash, error => !error.killed && error.stdout.split(/\r?\n/).includes(phase));
    const reader = host === 'desktop' ? await openDesktopPage(directory, 'vue') : await openServerPage(browser, directory, 'react');
    try {
      await reader.page.getByText(/^Noyau \d/).waitFor();
      const old = phase === '暂存中';
      assert.equal(await reader.page.getByLabel('标题', { exact: true }).inputValue(), old ? '旧标题' : '包内标题');
      assert.equal(await reader.page.getByLabel('正文').inputValue(), old ? '旧正文' : '包内正文');
      assert.equal((await readdir(directory)).includes('旧附件'), old);
    } finally { await reader.close(); }
  }
});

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

  async function read(page) {
    await page.getByText(/^Noyau \d/).waitFor();
    return [await page.getByLabel('标题', { exact: true }).inputValue(), await page.getByLabel('正文').inputValue()];
  }

  let desktopBusy, serverBusy;
  const server = await openServerPage(browser, directory, 'react');
  try {
    await save(server.page, 'Server 保存', '交接测试 A');
    desktopBusy = await expectDesktopBusy(alias);
  } finally {
    await server.crash();
  }

  const desktop = await openDesktopPage(alias, 'vue');
  try {
    check(t, 'handoff/server', { busy: directoryBusy, note: ['Server 保存', '交接测试 A'] },
      { busy: desktopBusy, note: await read(desktop.page) });
    await save(desktop.page, 'App 保存', '交接测试 B');
    serverBusy = await expectBusy(run(process.execPath, [path.join(examples, 'server'), directory, '0'],
      { timeout: 15000 }), 'stderr');
  } finally {
    await desktop.crash();
  }

  const reopened = await openServerPage(browser, directory, 'react');
  try {
    check(t, 'handoff/desktop', { busy: directoryBusy, note: ['App 保存', '交接测试 B'] },
      { busy: serverBusy, note: await read(reopened.page) });
  } finally {
    await reopened.close();
  }
});

test('只接入核心清理可重建缓存，两端读回同一份原图、设置与任务并重建缩略图', { timeout: 60000 }, async t => {
  const { galleryProduct } = require('./fixtures/gallery-product.cjs');
  const { serve } = fromServer('@rain-noyau/server');
  const root = await mkdtemp(path.join(tmpdir(), 'noyau-gallery-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const directory = path.join(root, 'data');
  const product = galleryProduct(directory);
  await mkdir(product.page);
  await writeFile(path.join(product.page, 'index.html'), '<!doctype html><title>相册</title>');
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  function call(page, operation, input = null) {
    return page.evaluate(async ([operation, input]) => {
      const response = await fetch('/api/modules/gallery/' + operation, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
      });
      if (!response.ok) throw new Error(await response.text());
      return (await response.json()).data;
    }, [operation, input]);
  }
  const original = Buffer.concat([Buffer.from('P5\n2 2\n255\n'), Buffer.from([0, 64, 128, 255])]);
  const thumbnail = Buffer.concat([Buffer.from('P5\n1 1\n255\n'), Buffer.from([112])]).toString('base64');
  const unclassified = path.join(directory, 'old-thumbnail.bin');
  const server = await serve(product, directory, 0);
  let retained;
  try {
    await writeFile(unclassified, Buffer.from([0, 255]));
    await page.goto(server.url);
    await call(page, 'save', original.toString('base64'));
    retained = await call(page, 'read');
    assert.deepEqual(Buffer.from(retained.photo.bytes, 'base64'), original);
    assert.equal(retained.photo.title, '灰阶样本');
    assert.deepEqual(retained.settings.map(row => row.theme), ['深色']);
    assert.deepEqual(retained.tasks.map(({ key, status }) => [key, status]), [['print-1', '待执行']]);
    await call(page, 'rebuild');
    assert.deepEqual((await call(page, 'read')).thumbnails, [thumbnail]);
    assert.equal(await call(page, 'clear'), 1);
  } finally { await server.close(); }

  const app = await electron.launch({
    executablePath: electronExecutable,
    args: [path.join(__dirname, 'fixtures/gallery-product.cjs'), '--data-dir=' + directory],
  });
  try {
    const desktop = await app.firstWindow();
    await desktop.waitForURL('noyau://product/');
    assert.deepEqual(await call(desktop, 'read'), retained);
    await call(desktop, 'rebuild');
    assert.deepEqual((await call(desktop, 'read')).thumbnails, [thumbnail]);
    assert.equal(await call(desktop, 'clear'), 1);
  } finally { await app.close(); }

  const reopened = await serve(product, directory, 0);
  try {
    await page.goto(reopened.url);
    assert.deepEqual(await call(page, 'read'), retained);
    assert.deepEqual(await readFile(unclassified), Buffer.from([0, 255]));
  } finally { await reopened.close(); }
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

test('Server 停服时桌面仍提示占用，完成在途保存后桌面立即接管', { timeout: 60000 }, async t => {
  const { serve } = fromServer('@rain-noyau/server');
  const product = fromServer('@noyau-example/notes').createNotesProduct();
  const [notes] = product.modules;
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const operations = { ...notes.operations, async save(input, use) {
    const note = notes.operations.save(input, use);
    started.resolve();
    await resume.promise;
    return note;
  } };
  const directory = await mkdtemp(path.join(tmpdir(), 'noyau-server-drain-'));
  let server, closing, browser, desktop;
  t.after(async () => {
    resume.resolve();
    await browser?.close();
    await (closing ?? server?.close());
    await desktop?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  server = await serve({ page: product.page, modules: [{ ...notes, operations }] }, directory, 0);
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage();
  await page.goto(server.url);
  await page.getByText(/^Noyau \d/).waitFor();
  const saving = save(page, '在途笔记', '停服前的正文');
  await Promise.race([started.promise, saving]);
  closing = server.close();
  await expectDesktopBusy(directory);
  const result = await fetch(server.url + '/api/modules/notes/create', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '停服后的笔记' }), signal: t.signal,
  }).then(response => response.status, error => error.cause?.code);
  assert.ok(result === 'ECONNREFUSED' || result === 503, `停服后的写入返回了 ${result}`);
  resume.resolve();
  await saving;
  const closed = await Promise.race([closing.then(() => true), delay(5000, false, { ref: false })]);
  assert.ok(closed, '保存已完成，停服仍在等待浏览器关闭连接');
  desktop = await openDesktopPage(directory, 'vue');
  await desktop.page.getByText(/^Noyau \d/).waitFor();
  assert.equal(await desktop.page.getByLabel('标题', { exact: true }).inputValue(), '在途笔记');
  assert.equal(await desktop.page.getByLabel('正文').inputValue(), '停服前的正文');
});

test('提交途中强退，原端与接管端都读回完整的一版', { timeout: 60000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'noyau-interrupted-save-'));
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const seed = await openServerPage(browser, directory, 'react');
    try {
      await save(seed.page, '旧标题', '旧正文');
    } finally {
      await seed.close();
    }
    const fixture = 'interrupted-save.cjs';
    for (const host of ['server', 'desktop']) {
      const crash = host === 'desktop' ? runDesktopFixture(fixture, directory) :
        run(process.execPath, [path.join(__dirname, 'fixtures', fixture), '--data-dir=' + directory], { timeout: 15000 });
      await assert.rejects(crash, error => !error.killed && error.stdout.split(/\r?\n/).includes('已修改标题，尚未提交'));
      for (const reader of ['server', 'desktop']) {
        const editor = reader === 'desktop' ? await openDesktopPage(directory, 'vue') :
          await openServerPage(browser, directory, 'react');
        try {
          await editor.page.getByText(/^Noyau \d/).waitFor();
          check(t, `save/${host}/${reader}`, ['旧标题', '旧正文'], [
            await editor.page.getByLabel('标题', { exact: true }).inputValue(),
            await editor.page.getByLabel('正文').inputValue(),
          ]);
        } finally {
          await editor.close();
        }
      }
    }
  } finally {
    await browser.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
