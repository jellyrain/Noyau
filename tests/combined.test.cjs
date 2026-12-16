const { copyFile, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { chromium, _electron: electron } = require('playwright-core');
const { serve } = require('../src/packages/server');
const { check } = require('./fixtures/acceptance.cjs');
const { electron: executablePath } = require('./fixtures/run-host.cjs');
const { createProduct } = require('./fixtures/scheduled-notes.cjs');
const { request, waitForSettledTasks } = require('./fixtures/task-host.cjs');

async function withPage(browser, host, directory, use) {
  if (host === 'desktop') {
    const app = await electron.launch({ executablePath, args: [require.resolve('./fixtures/scheduled-notes.cjs'), directory] });
    try {
      const page = await app.firstWindow();
      await page.waitForURL('noyau://product/');
      return await use(page);
    } finally { await app.close(); }
  }
  const server = await serve(createProduct(directory), directory, 0);
  try {
    const page = await browser.newPage();
    try {
      await page.goto(server.url);
      return await use(page);
    } finally { await page.close(); }
  } finally { await server.close(); }
}

for (const [host, reader] of [['desktop', 'server'], ['server', 'desktop']]) {
  test(`${host} 保存笔记后由任务调用手动导出，${reader} 从空目录导入并读回`, { timeout: 60000 }, async t => {
    const root = await mkdtemp(join(tmpdir(), 'noyau-scheduled-'));
    t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
    const source = join(root, host);
    const target = join(root, reader);
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const { id, tasks } = await withPage(browser, host, source, async page => {
      await page.getByLabel('标题', { exact: true }).fill('首条笔记');
      await page.getByLabel('正文').fill('原文 A');
      await page.getByRole('button', { name: '保存', exact: true }).click();
      await page.getByText('已保存', { exact: true }).waitFor();
      const id = await page.evaluate(request, ['schedule', 'due']);
      const tasks = await waitForSettledTasks(module => page.evaluate(request, [module]), t.signal);
      return { id, tasks };
    });
    await copyFile(source + '.noyau-export.jsonl', target + '.noyau-export.jsonl');
    await withPage(browser, reader, target, async page => {
      await page.getByRole('button', { name: '从文件导入' }).click();
      await page.getByText('已导入 1 条记录', { exact: true }).waitFor();
      await page.waitForFunction(() => Boolean(document.querySelector('textarea')?.value));
      check(t, 'export/' + host, {
        title: '首条笔记', body: '原文 A', tasks: [{ id, name: '导出笔记', status: 'completed' }],
      }, {
        tasks,
        title: await page.getByLabel('标题', { exact: true }).inputValue(),
        body: await page.getByLabel('正文').inputValue(),
      });
    });
  });
}
