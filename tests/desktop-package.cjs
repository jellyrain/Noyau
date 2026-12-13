const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { machine, tmpdir, version: osVersion } = require('node:os');
const { join, relative, resolve } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');
const { packUpdate, inspectorPort, interruptAfter } = require('./fixtures/desktop-update.cjs');

const example = resolve(__dirname, '../src/examples/desktop');
const windows = process.platform === 'win32';

test('最小笔记从桌面发布包保存、升级，中断后从原图形入口读回配套资料', async t => {
  if (process.argv[3]) assert.equal(process.arch, process.argv[3]);
  assert.equal(machine().replace('aarch64', 'arm64').replace('x86_64', 'x64'), process.arch);
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'noyau package ')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const output = process.argv[2] ? resolve(process.argv[2]) : join(root, 'out');
  if (windows) execFileSync(process.execPath, [join(example, 'pack.cjs'), output], { stdio: 'inherit' });
  const manifest = JSON.parse(readFileSync(join(output, 'manifest.json')));
  const formats = windows ? ['zip', 'exe'] : ['tar.gz'];
  assert.deepEqual(manifest.map(item => item.format), formats);
  const updates = join(output, 'updates');
  const candidates = packUpdate(example, updates);
  for (const item of manifest) {
    await t.test(item.file, async () => {
      const result = await verifyPackage(root, output, item);
      const candidate = candidates.find(candidate => candidate.format === item.format);
      const digest = createHash('sha256').update(readFileSync(join(updates, candidate.file))).digest('hex');
      assert.equal(digest, candidate.sha256);
      assert.equal(candidate.version, '0.2.0');
      result.update = { ...candidate, digest };
      result.interruptions = await verifyUpgrade(root, result, updates);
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
  const product = JSON.parse(readFileSync(join(bundle, 'resources/app/current/package.json')));
  assert.equal(product.productName, item.product);
  assert.equal(product.version, version);
  const expected = { title: file, body: '从图形入口重开' };
  const home = join(root, format + '-home');
  mkdirSync(home);
  for (const reopening of [false, true]) {
    const updates = join(root, 'updates-' + format + '.json');
    const app = await openEntry(executablePath, home, updates);
    try {
      const page = app.page;
      await page.getByText('Noyau ' + noyauVersion, { exact: true }).waitFor();
      assert.deepEqual(await readDesktopInfo(page), { version, directory: join(home, '.noyau/notes'), dataVersion: 1, format });
      const title = page.getByLabel('标题', { exact: true });
      const body = page.getByLabel('正文');
      if (reopening) {
        const actual = { title: await title.inputValue(), body: await body.inputValue() };
        assert.deepEqual(actual, expected);
        const system = windows ? osVersion() : readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="(.*)"$/m)[1];
        return { ...item, system, entry: windows ? relative(root, executablePath) : executablePath, expected, actual };
      }
      const damaged = item.file.replace(version, '0.2.0');
      writeFileSync(join(root, damaged), '损坏的文件');
      writeFileSync(updates, JSON.stringify([{ ...item, file: damaged, version: '0.2.0', sha256: '0'.repeat(64) }]));
      await page.getByRole('button', { name: '安装更新' }).click({ timeout: 3000 });
      await page.getByText(/SHA-256/).waitFor({ timeout: 3000 });
      await title.fill(expected.title);
      await body.fill(expected.body);
      await page.getByRole('button', { name: '安装更新' }).click();
      const prompt = page.getByRole('dialog', { name: '放弃未保存的修改？' });
      await prompt.getByRole('button', { name: '取消' }).click({ timeout: 3000 });
      await page.getByRole('button', { name: '保存', exact: true }).click();
      await page.getByText('已保存', { exact: true }).waitFor();
    } finally { await app.close(); }
  }
}

async function verifyUpgrade(root, result, updates) {
  const { format, entry, version, expected } = result;
  const executable = resolve(root, entry);
  const home = join(root, format + '-home');
  const directory = join(home, '.noyau/notes');
  const manifest = join(updates, 'manifest.json');
  const before = { version, directory, dataVersion: 1, format, ...expected };
  const after = { ...before, version: '0.2.0', dataVersion: 2, body: '新版正文：从图形入口重开' };
  const records = [];
  for (const [stage, method] of [['程序替换', 'renameSync'], ['成功后清理', 'rmSync']]) {
    const cleanup = method === 'rmSync';
    const port = await inspectorPort();
    const evidence = join(root, format + stage);
    const app = await openEntry(executable, home, manifest, port);
    try {
      assert.deepEqual(await readNote(app.page, result.noyauVersion), before);
      await interruptAfter(port, method, evidence);
      await Promise.all([
        app.page.waitForEvent('close', { timeout: 15000 }),
        app.page.getByRole('button', { name: '安装更新' }).click(),
      ]);
      if (cleanup) {
        const candidate = await app.reconnect();
        try {
          const actual = await readNote(candidate, result.update.noyauVersion);
          assert.deepEqual(actual, after);
          records.push({ stage: '首次启动', expected: after, actual });
          await candidate.getByLabel('标题', { exact: true }).fill('新版保存');
          await candidate.getByRole('button', { name: '保存', exact: true }).click();
          await candidate.getByText('已保存', { exact: true }).waitFor();
        } finally { await candidate.close(); }
      }
      const [code] = await app.exit;
      assert.notEqual(code, 0);
    } finally { if (!app.page.isClosed()) await app.close(); }
    const workspace = readFileSync(evidence, 'utf8');
    assert.equal(existsSync(join(workspace, '..', 'current')), cleanup);
    assert.equal(existsSync(join(workspace, 'previous')), !cleanup);
    assert.equal(existsSync(join(workspace, 'packages')), true);
    const restored = await openEntry(executable, home);
    try {
      const actual = await readNote(restored.page, cleanup ? result.update.noyauVersion : result.noyauVersion);
      const wanted = cleanup ? { ...after, title: '新版保存' } : before;
      assert.deepEqual(actual, wanted);
      records.push({ stage, expected: wanted, actual });
      for (const path of cleanup ? ['candidate', 'previous', 'packages'] : ['candidate', 'previous']) {
        assert.equal(existsSync(join(workspace, path)), false);
      }
    } finally { await restored.close(); }
  }
  return records;
}

async function readNote(page, version) {
  await page.getByText('Noyau ' + version, { exact: true }).waitFor();
  return {
    ...await readDesktopInfo(page),
    title: await page.getByLabel('标题', { exact: true }).inputValue(),
    body: await page.getByLabel('正文').inputValue(),
  };
}

async function readDesktopInfo(page) {
  return page.evaluate(async () => {
    const response = await fetch('/api/modules/desktop/info', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null',
    });
    if (!response.ok) throw new Error(await response.text());
    return (await response.json()).data;
  });
}

async function openEntry(entry, home, updates, portNumber) {
  const profile = join(home, '.config/notes');
  const activePort = join(profile, 'DevToolsActivePort');
  rmSync(activePort, { force: true });
  const args = ['--remote-debugging-port=0'];
  if (updates) args.push('--update-manifest=' + updates);
  if (portNumber) args.push('--inspect=127.0.0.1:' + portNumber);
  let child;
  if (windows) {
    args.push('--user-data-dir=' + profile);
    const launch = `
      $ErrorActionPreference = 'Stop'
      [Console]::InputEncoding = [Text.Encoding]::UTF8
      $launch = [Console]::ReadLine() | ConvertFrom-Json
      $process = Start-Process -FilePath $launch.entry -ArgumentList $launch.args -PassThru -WindowStyle Hidden
      if (!$process.WaitForExit(90000)) { $process.Kill(); exit 1 }
      exit $process.ExitCode`;
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', launch], {
      stdio: ['pipe', 'inherit', 'inherit'], env: { ...process.env, USERPROFILE: home },
    });
    child.stdin.end(JSON.stringify({ entry, args: args.map(arg => '"' + arg + '"') }) + '\n');
  } else {
    child = spawn(entry, args, {
      stdio: 'inherit', timeout: 90000, env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config') },
    });
  }
  const exit = once(child, 'exit');
  const page = await connect(child, activePort);
  rmSync(activePort, { force: true });
  return { page, exit, reconnect: () => connect(child, activePort), async close() {
    await page.close();
    const [code] = await exit;
    assert.equal(code, 0);
  } };
}

async function connect(child, activePort) {
  const deadline = Date.now() + 30000;
  let port, endpoint;
  while (!endpoint) {
    if (child.exitCode !== null || child.signalCode || Date.now() > deadline) throw new Error('无法从图形入口启动：' + activePort);
    await delay(100);
    if (existsSync(activePort)) [port, endpoint] = readFileSync(activePort, 'utf8').trim().split(/\r?\n/);
  }
  const browser = await chromium.connectOverCDP('ws://127.0.0.1:' + port + endpoint, { timeout: 10000 });
  const [context] = browser.contexts();
  return context.pages()[0] ?? await context.waitForEvent('page', { timeout: 15000 });
}
