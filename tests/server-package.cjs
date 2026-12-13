const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
const { machine, tmpdir, version: osVersion } = require('node:os');
const { join, resolve } = require('node:path');
const { createInterface } = require('node:readline');
const test = require('node:test');
const { chromium } = require('playwright-core');
const { unpackServer } = require('./fixtures/unpack-server.cjs');

const example = resolve(__dirname, '../src/examples/server');
const windows = process.platform === 'win32';

test('解压独立 Server，在本机产品页保存，前台停服后从原命令读回', async t => {
  if (process.argv[3]) assert.equal(process.arch, process.argv[3]);
  assert.equal(machine().replace('aarch64', 'arm64').replace('x86_64', 'x64'), process.arch);
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'noyau server ')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const output = process.argv[2] ? resolve(process.argv[2]) : join(root, 'out');
  execFileSync(process.execPath, [join(example, 'pack.cjs'), output], { stdio: 'inherit' });
  const { version, dependencies } = require(join(example, 'package.json'));
  const noyauVersion = dependencies['@rain-noyau/server'].replace(/^workspace:/, '');
  const { item, archive, entry } = unpackServer(output, root, { product: 'notes', version, noyauVersion });
  const channel = process.arch === 'x64' ? 'chrome' : windows ? 'msedge' : undefined;
  const browser = await chromium.launch({ channel });
  t.after(() => browser.close());
  const expected = { title: item.file, body: '从本机入口重开' };
  const urls = [];
  let actual;
  for (const reopening of [false, true]) {
    const server = await start(root, entry, version);
    try {
      urls.push(server.url);
      const page = await browser.newPage();
      await page.goto(server.url);
      await page.getByText('Noyau ' + noyauVersion, { exact: true }).waitFor();
      const title = page.getByLabel('标题', { exact: true });
      const body = page.getByLabel('正文');
      if (reopening) {
        actual = { title: await title.inputValue(), body: await body.inputValue() };
        assert.deepEqual(actual, expected);
      } else {
        await title.fill(expected.title);
        await body.fill(expected.body);
        await page.getByRole('button', { name: '保存', exact: true }).click();
        await page.getByText('已保存', { exact: true }).waitFor();
      }
      await page.close();
    } finally { await server.stop(); }
  }
  const system = windows ? osVersion() : readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="(.*)"$/m)[1];
  const record = { ...item, system, entry, urls, expected, actual };
  writeFileSync(archive + '.json', JSON.stringify(record, null, 2) + '\n');
});

async function start(root, entry, version) {
  const args = ['data dir', '0'];
  const child = spawn(windows ? process.env.ComSpec : entry, windows ? ['/d', '/c', entry, ...args] : args, {
    cwd: root, windowsHide: true,
    env: { PATH: '', SystemRoot: process.env.SystemRoot, HOME: root, USERPROFILE: root },
  });
  const exit = once(child, 'close');
  child.stderr.pipe(process.stderr);
  const lines = createInterface({ input: child.stdout });
  let stopped = false;
  lines.on('line', line => { if (line === '已停服') stopped = true; });
  let started = false;
  const startup = setTimeout(terminate, 60000);
  try {
    for await (const line of lines) {
      if (line === `notes ${version} · Node.js ${process.versions.node} · ${process.arch}`) started = true;
      if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(line)) continue;
      assert.ok(started, '启动日志中的产品版本、Node.js 版本或架构与清单不符');
      return { url: line, stop };
    }
    throw new Error('独立 Server 未输出本机地址');
  } catch (error) {
    terminate();
    throw error;
  } finally { clearTimeout(startup); }

  function terminate() {
    if (!child.pid || child.exitCode !== null || child.signalCode) return;
    if (windows) execFileSync('taskkill', ['/pid', child.pid, '/t', '/f'], { windowsHide: true });
    else child.kill('SIGKILL');
  }

  async function stop() {
    const timer = setTimeout(terminate, 15000);
    try {
      if (windows) {
        execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
          join(__dirname, 'fixtures/interrupt-server.ps1'), child.pid, join(root, 'notes/node.exe')]);
      } else child.kill('SIGINT');
      const [code] = await exit;
      assert.equal(code, 0);
      assert.ok(stopped, 'Server 应在释放资料目录后报告已停服');
    } finally {
      clearTimeout(timer);
      terminate();
    }
  }
}
