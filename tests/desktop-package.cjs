const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { machine, tmpdir, version: osVersion } = require('node:os');
const { join, relative, resolve } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');

const example = resolve(__dirname, '../src/examples/desktop');
const windows = process.platform === 'win32';

test('最小笔记从桌面发布包的图形入口保存，关闭重开后读回', async t => {
  if (process.argv[3]) assert.equal(process.arch, process.argv[3]);
  assert.equal(machine().replace('aarch64', 'arm64').replace('x86_64', 'x64'), process.arch);
  const root = mkdtempSync(join(tmpdir(), 'noyau package '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const output = process.argv[2] ? resolve(process.argv[2]) : join(root, 'out');
  if (windows) execFileSync(process.execPath, [join(example, 'pack.cjs'), output], { stdio: 'inherit' });
  const manifest = JSON.parse(readFileSync(join(output, 'manifest.json')));
  const formats = windows ? ['zip', 'exe'] : ['tar.gz'];
  assert.deepEqual(manifest.map(item => item.format), formats);
  for (const item of manifest) {
    await t.test(item.file, async () => {
      const result = await verifyPackage(root, output, item);
      writeFileSync(join(output, item.file + '.json'), JSON.stringify(result, null, 2) + '\n');
    });
  }
});

async function verifyPackage(root, output, item) {
  const { format } = item;
  const platform = windows ? 'windows' : 'ubuntu';
  const version = require(join(example, 'package.json')).version;
  const file = `notes-${version}-desktop-${platform}-${process.arch}.${format}`;
  const archive = join(output, file);
  const noyauVersion = require(join(example, 'package.json')).dependencies['@rain-noyau/desktop'].replace(/^workspace:/, '');
  assert.deepEqual(item, {
    product: 'notes', version, runtime: 'desktop', platform, arch: process.arch, format, file, noyauVersion,
    sha256: createHash('sha256').update(readFileSync(archive)).digest('hex'),
  });
  let bundle;
  let executablePath;
  if (format === 'exe') {
    const desktop = join(root, 'Desktop');
    execFileSync(archive, ['--install', join(root, 'Programs'), desktop]);
    bundle = join(root, 'Programs/notes');
    executablePath = join(desktop, 'notes.lnk');
  } else if (format === 'zip') {
    execFileSync('tar', ['-xf', archive, '-C', root]);
    bundle = join(root, 'notes');
    executablePath = join(bundle, 'notes.exe');
  } else {
    bundle = '/opt/notes';
    executablePath = join(bundle, 'notes');
    const sandbox = statSync(join(bundle, 'chrome-sandbox'));
    assert.equal(sandbox.uid, 0);
    assert.equal(sandbox.mode & 0o7777, 0o4755);
    assert.notEqual(process.getuid(), 0);
    execFileSync('tar', ['--compare', '--gzip', '--file', archive, '--directory', join(bundle, '..')]);
  }
  const product = JSON.parse(readFileSync(join(bundle, 'resources/app/package.json')));
  assert.equal(product.productName, item.product);
  assert.equal(product.version, version);
  const expected = { title: file, body: '从图形入口重开' };
  for (const reopening of [false, true]) {
    const app = await openEntry(executablePath, join(root, format + '-data'), join(root, format + '-profile-' + reopening));
    try {
      const page = app.page;
      await page.getByText('Noyau ' + noyauVersion, { exact: true }).waitFor();
      const title = page.getByLabel('标题', { exact: true });
      const body = page.getByLabel('正文');
      if (reopening) {
        const actual = { title: await title.inputValue(), body: await body.inputValue() };
        assert.deepEqual(actual, expected);
        const system = windows ? osVersion() : readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="(.*)"$/m)[1];
        return { ...item, system, entry: windows ? relative(root, executablePath) : executablePath, expected, actual };
      }
      await title.fill(expected.title);
      await body.fill(expected.body);
      await page.getByRole('button', { name: '保存', exact: true }).click();
      await page.getByText('已保存', { exact: true }).waitFor();
    } finally { await app.close(); }
  }
}

async function openEntry(entry, data, profile) {
  const args = ['--remote-debugging-port=0', '--data-dir=' + data, '--user-data-dir=' + profile];
  let child;
  if (windows) {
    const launch = `
      $ErrorActionPreference = 'Stop'
      [Console]::InputEncoding = [Text.Encoding]::UTF8
      $launch = [Console]::ReadLine() | ConvertFrom-Json
      $process = Start-Process -FilePath $launch.entry -ArgumentList $launch.args -PassThru -WindowStyle Hidden
      if (!$process.WaitForExit(90000)) { $process.Kill(); exit 1 }
      exit $process.ExitCode`;
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', launch], { stdio: ['pipe', 'inherit', 'inherit'] });
    child.stdin.end(JSON.stringify({ entry, args: args.map(arg => '"' + arg + '"') }) + '\n');
  } else {
    child = spawn(entry, args, { stdio: 'inherit', timeout: 90000 });
  }
  const exit = once(child, 'exit');
  const activePort = join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 30000;
  let port, endpoint;
  while (!endpoint) {
    if (child.exitCode !== null || child.signalCode || Date.now() > deadline) throw new Error('无法从图形入口启动：' + entry);
    await delay(100);
    if (existsSync(activePort)) [port, endpoint] = readFileSync(activePort, 'utf8').trim().split(/\r?\n/);
  }
  const browser = await chromium.connectOverCDP('ws://127.0.0.1:' + port + endpoint, { timeout: 10000 });
  const [context] = browser.contexts();
  const page = context.pages()[0] ?? await context.waitForEvent('page', { timeout: 15000 });
  return { page, async close() {
    await page.close();
    await browser.close();
    const [code] = await exit;
    assert.equal(code, 0);
  } };
}
