const { check: record } = require('./fixtures/acceptance.cjs');
const { cp, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { chromium, _electron: electron } = require('playwright-core');
const { serve } = require('../src/packages/server');
const { electron: executablePath } = require('./fixtures/run-host.cjs');
const { createProduct } = require('./fixtures/history/product.cjs');
const samples = require('./fixtures/history/samples.json');

const history = join(__dirname, 'fixtures/history');

async function checkSamples(t, host, withPage) {
  for (const sample of samples) {
    async function check(source, exported) {
      await t.test(source, async t => {
        const root = await mkdtemp(join(tmpdir(), 'noyau-history-'));
        t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
        const directory = join(root, 'notes');
        const file = join(root, 'export');
        await cp(join(history, source), exported ? file : directory, { recursive: !exported });
        await withPage(directory, file, async page => {
          if (exported) {
            await page.getByText('没有笔记', { exact: true }).waitFor();
            if (exported.passphrase) await page.getByLabel('导入口令').fill(exported.passphrase);
            await page.getByRole('button', { name: '导入笔记' }).click();
          }
          await page.locator('article').first().waitFor();
          record(t, `history/${host}/${source}`, { titles: [sample.note.title], bodies: [sample.note.body] }, {
            titles: await page.locator('article h1').allTextContents(),
            bodies: await page.locator('article p').allTextContents(),
          });
        });
      });
    }
    await check(sample.directory);
    for (const exported of sample.exports) await check(exported.path, exported);
  }
}

test('桌面 App 从产品页读回历史笔记', t => checkSamples(t, 'desktop', async (directory, file, check) => {
  const app = await electron.launch({ executablePath, args: [join(history, 'product.cjs'), directory, file] });
  try {
    const page = await app.firstWindow({ timeout: 15000 });
    await page.waitForURL('noyau://product/');
    await check(page);
  } finally { await app.close(); }
}));

test('独立 Server 从产品页读回历史笔记', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  await checkSamples(t, 'server', async (directory, file, check) => {
    const server = await serve(createProduct(file), directory, 0);
    try {
      const page = await browser.newPage();
      try {
        await page.goto(server.url);
        await check(page);
      } finally { await page.close(); }
    } finally { await server.close(); }
  });
});
