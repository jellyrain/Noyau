const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } = require('node:fs');
const { machine, tmpdir, version: osVersion } = require('node:os');
const { join, parse, relative, resolve } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');
const { load, packFixture, packUpdate, pkg } = require('./fixtures/desktop-update.cjs');
const { previous, version: previousElectron } = require('./fixtures/pack-previous.cjs');

const example = resolve(__dirname, '../src/examples/desktop');
const windows = process.platform === 'win32';

test('最小笔记从桌面发布包升级，首次启动失败回退，成功后从原入口读回配套资料', async t => {
  if (process.argv[3]) assert.equal(process.arch, process.argv[3]);
  assert.equal(machine().replace('aarch64', 'arm64').replace('x86_64', 'x64'), process.arch);
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'noyau package ')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const output = process.argv[2] ? resolve(process.argv[2]) : join(root, 'out');
  if (windows) {
    if (process.argv[4]) previous(output, resolve(process.argv[4]));
    else require(join(example, 'pack.cjs'))(output);
  }
  const manifest = JSON.parse(readFileSync(join(output, 'manifest.json')));
  const formats = windows ? ['zip', 'exe'] : ['tar.gz'];
  assert.deepEqual(manifest.map(item => item.format), formats);
  const updates = join(output, 'updates');
  const candidates = packUpdate(updates);
  const electron = require(join(example, 'package.json')).dependencies.electron;
  for (const item of manifest) {
    await t.test(item.file, async () => {
      const result = await verifyPackage(root, output, item);
      if (process.argv[4]) {
        assert.equal(item.electronVersion, previousElectron);
        assert.notEqual(previousElectron, electron);
      }
      const candidate = candidates.find(candidate => candidate.format === item.format);
      const digest = createHash('sha256').update(readFileSync(join(updates, candidate.file))).digest('hex');
      assert.equal(digest, candidate.sha256);
      assert.equal(candidate.version, '0.2.0');
      assert.equal(candidate.electronVersion, electron);
      result.update = { ...candidate, digest };
      result.upgrade = await verifyUpgrade(root, result, updates);
      writeFileSync(join(output, item.file + '.json'), JSON.stringify(result, null, 2) + '\n');
    });
  }
});

test('Windows 安装版按产品要求限制安装盘符', { skip: !windows }, t => {
  const root = mkdtempSync(join(tmpdir(), 'noyau drive '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const output = join(root, 'out');
  const { packDesktop } = load('@rain-noyau/desktop/pack');
  const allowed = parse(root).root.toUpperCase().startsWith('D:') ? 'E' : 'D';
  const [item] = packFixture(output, pkg, options => packDesktop({
    ...options, formats: ['exe'], installDrives: [allowed.toLowerCase()],
  }));
  const result = spawnSync(join(output, item.file), ['--install', root, join(root, 'Desktop')], {
    encoding: 'utf8', windowsHide: true,
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, new RegExp('只允许安装到.*' + allowed + ':'));
  assert.equal(existsSync(join(root, 'notes')), false);
  assert.equal(existsSync(join(root, 'Desktop/notes.lnk')), false);
  assert.throws(() => packFixture(join(root, 'invalid'), pkg, options => packDesktop({
    ...options, formats: ['exe'], installDrives: ['?'],
  })), /盘符/);
});

function verifyShortcut(desktop, bundle) {
  const entry = join(desktop, 'notes.lnk');
  assert.ok(existsSync(join(bundle, 'notes.exe')));
  assert.ok(existsSync(entry));
  const script = [
    '[Console]::InputEncoding = [Console]::OutputEncoding = [Text.Encoding]::UTF8',
    '$folder = (New-Object -ComObject Shell.Application).NameSpace([Console]::ReadLine())',
    '$link = $folder.ParseName("notes.lnk").GetLink',
    '$link.Path',
    '$link.WorkingDirectory',
  ].join('\n');
  const paths = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: desktop + '\n', encoding: 'utf8', windowsHide: true,
  }).trim().split(/\r?\n/);
  assert.deepEqual(paths, [join(bundle, 'notes.exe'), bundle]);
  return entry;
}

function verifyConflicts(root, archive, home, desktop) {
  function reject(folder, reason, linkDirectory = join(root, 'unused-desktop')) {
    const result = spawnSync(archive, ['--install', folder, linkDirectory], {
      encoding: 'utf8', windowsHide: true, env: { ...process.env, USERPROFILE: home },
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, reason);
  }
  const occupied = join(root, 'occupied');
  const kept = join(occupied, 'notes', '旧资料.txt');
  mkdirSync(join(occupied, 'notes'), { recursive: true });
  writeFileSync(kept, '保留');
  reject(occupied, /安装目录已存在/);
  assert.equal(readFileSync(kept, 'utf8'), '保留');
  reject(kept, /安装位置不可用/);
  const other = join(root, 'other');
  reject(other, /快捷方式已存在/, desktop);
  assert.equal(existsSync(join(other, 'notes')), false);
  const data = join(home, '.noyau/notes');
  reject(join(data, 'apps'), /资料目录/);
  assert.equal(existsSync(join(data, 'apps')), false);
  mkdirSync(data, { recursive: true });
  const alias = join(root, 'alias');
  symlinkSync(data, alias, 'junction');
  reject(alias, /资料目录/);
  assert.equal(existsSync(join(data, 'notes')), false);
}

async function verifyPackage(root, output, item) {
  const { format } = item;
  const platform = windows ? 'windows' : 'ubuntu';
  const version = require(join(example, 'package.json')).version;
  const file = `notes-${version}-desktop-${platform}-${process.arch}.${format}`;
  const archive = join(output, file);
  const noyauVersion = require(join(example, 'package.json')).dependencies['@rain-noyau/desktop'].replace(/^workspace:/, '');
  assert.deepEqual(item, {
    product: 'notes', version, runtime: 'desktop', platform, arch: process.arch, format, file, noyauVersion,
    electronVersion: process.argv[4] ? previousElectron : require(join(example, 'package.json')).dependencies.electron,
    sha256: createHash('sha256').update(readFileSync(archive)).digest('hex'),
  });
  let bundle;
  let executablePath;
  let installation;
  if (format === 'exe') {
    const local = join(root, 'LocalAppData');
    const defaultDesktop = join(root, 'default-desktop');
    execFileSync(archive, ['--install-default', local, defaultDesktop]);
    const installed = join(local, 'Programs/notes');
    const defaultEntry = verifyShortcut(defaultDesktop, installed);
    const home = join(root, 'default-home');
    mkdirSync(home);
    verifyConflicts(root, archive, home, defaultDesktop);
    const app = await openEntry(defaultEntry, home);
    try {
      await app.page.getByText('Noyau ' + noyauVersion, { exact: true }).waitFor();
      assert.deepEqual(await readDesktopInfo(app.page), {
        version, directory: join(home, '.noyau/notes'), dataVersion: 1, format, electronVersion: item.electronVersion,
      });
    } finally { await app.close(); }

    const desktop = join(root, 'Desktop');
    const selected = join(root, '我的 应用 🌧');
    execFileSync(archive, ['--install', selected, desktop]);
    bundle = join(selected, 'notes');
    executablePath = verifyShortcut(desktop, bundle);
    installation = {
      default: { folder: relative(root, installed), entry: relative(root, defaultEntry) },
      selected: { folder: relative(root, bundle), entry: relative(root, executablePath) },
    };
  } else if (format === 'zip') {
    execFileSync('tar', ['-xf', archive, '-C', root]);
    bundle = join(root, 'notes');
    executablePath = join(bundle, 'notes.exe');
  } else {
    bundle = '/opt/notes';
    executablePath = join(bundle, 'notes');
    const sandbox = statSync(join(bundle, 'current/chrome-sandbox'));
    assert.equal(sandbox.uid, 0);
    assert.equal(sandbox.mode & 0o7777, 0o4755);
    assert.notEqual(process.getuid(), 0);
    execFileSync('tar', ['--compare', '--gzip', '--file', archive, '--directory', join(bundle, '..')]);
  }
  const product = JSON.parse(readFileSync(join(bundle, 'current/resources/app/package.json')));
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
      assert.deepEqual(await readDesktopInfo(page), {
        version, directory: join(home, '.noyau/notes'), dataVersion: 1, format, electronVersion: item.electronVersion,
      });
      const title = page.getByLabel('标题', { exact: true });
      const body = page.getByLabel('正文');
      if (reopening) {
        const actual = { title: await title.inputValue(), body: await body.inputValue() };
        assert.deepEqual(actual, expected);
        const system = windows ? osVersion() : readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="(.*)"$/m)[1];
        return { ...item, system, entry: windows ? relative(root, executablePath) : executablePath, installation, expected, actual };
      }
      const damaged = item.file.replace(version, '0.2.0');
      writeFileSync(join(root, damaged), '损坏的文件');
      writeFileSync(updates, JSON.stringify([{ ...item, file: damaged, version: '0.2.0', sha256: '0'.repeat(64) }]));
      await page.getByRole('button', { name: '安装更新' }).click();
      await page.getByText(/SHA-256/).waitFor();
      await title.fill(expected.title);
      await body.fill(expected.body);
      await page.getByRole('button', { name: '安装更新' }).click();
      const prompt = page.getByRole('dialog', { name: '放弃未保存的修改？' });
      await prompt.getByRole('button', { name: '取消' }).click();
      await page.getByRole('button', { name: '保存', exact: true }).click();
      await page.getByText('已保存', { exact: true }).waitFor();
    } finally { await app.close(); }
  }
}

async function holdUpdateFile(folder) {
  const [worker] = globSync('.noyau-*.worker', { cwd: folder });
  assert.ok(worker);
  const script = `
    $ErrorActionPreference = 'Stop'
    [Console]::InputEncoding = [Text.Encoding]::UTF8
    $file = [IO.File]::Open([Console]::ReadLine(), 'Open', 'Read', 'ReadWrite')
    try { [Console]::WriteLine('open'); Start-Sleep -Milliseconds 1500 }
    finally { $file.Dispose() }`;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
  });
  child.stdin.end(join(folder, worker, 'version') + '\n');
  const [line] = await Promise.race([once(child.stdout, 'data'), once(child, 'exit')]);
  assert.equal(String(line).trim(), 'open');
  return join(folder, worker);
}

async function verifyUpgrade(root, result, updates) {
  const { format, entry, version, expected } = result;
  const executable = resolve(root, entry);
  const home = join(root, format + '-home');
  const directory = join(home, '.noyau/notes');
  const manifest = join(updates, 'manifest.json');
  const before = { version, directory, dataVersion: 1, format, electronVersion: result.electronVersion, ...expected };
  const after = { ...before, version: '0.2.0', dataVersion: 2, electronVersion: result.update.electronVersion, body: '新版正文：从图形入口重开' };
  const records = [];
  const cases = [
    { evidence: join(root, format + '-declined.json'), version: result.noyauVersion,
      first: before, saved: before, stage: '回退后重开' },
    { version: result.update.noyauVersion, first: after, saved: { ...after, title: '新版保存' }, stage: '新版保存后重开' },
  ];
  for (const { evidence, version, first, saved, stage } of cases) {
    const report = join(root, format + '-' + stage + '.txt');
    const app = await openEntry(executable, home, manifest, evidence, report);
    let page = app.page;
    let code;
    let worker;
    try {
      assert.deepEqual(await readNote(page, result.noyauVersion), before);
      await Promise.all([
        page.waitForEvent('close'),
        page.getByRole('button', { name: '安装更新' }).click(),
      ]);
      page = await app.reconnect();
      const actual = await readNote(page, version);
      const message = existsSync(report) ? readFileSync(report, 'utf8') : undefined;
      assert.deepEqual(actual, first, message);
      if (evidence) {
        assert.ok(existsSync(evidence), message ?? '新版未执行首次启动确认');
        const rejected = JSON.parse(readFileSync(evidence, 'utf8'));
        assert.equal(rejected.electronVersion, after.electronVersion);
        assert.equal(rejected.actual[0].body, after.body);
        records.push({ stage: '首次启动失败后自动回退', rejected, message, expected: before, actual });
      } else {
        const appearance = await page.evaluate(() => ({
          size: [innerWidth, innerHeight], controls: typeof window.noyauWindow,
        }));
        assert.deepEqual(appearance, { size: [900, 640], controls: 'object' });
        records.push({ stage: '首次启动成功', expected: after, actual, appearance });
        await page.getByLabel('标题', { exact: true }).fill('新版保存');
        await page.getByRole('button', { name: '保存', exact: true }).click();
        await page.getByText('已保存', { exact: true }).waitFor();
        if (format === 'exe') worker = await holdUpdateFile(join(root, result.installation.selected.folder));
        const closed = page.waitForEvent('close');
        await page.evaluate(() => { setTimeout(() => window.noyauWindow.close(), 10); });
        await closed;
      }
    } finally {
      if (!page.isClosed()) await page.close();
      [code] = await app.exit;
    }
    assert.equal(code, 0, stage);
    if (worker) assert.equal(existsSync(worker), false);
    const reopened = await openEntry(executable, home);
    try {
      const actual = await readNote(reopened.page, version);
      assert.deepEqual(actual, saved);
      records.push({ stage, expected: saved, actual });
    } finally { await reopened.close(); }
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

async function openEntry(entry, home, updates, evidence, report) {
  const profile = join(home, '.config/notes');
  const activePort = join(profile, 'DevToolsActivePort');
  rmSync(activePort, { force: true });
  const args = ['--remote-debugging-port=0'];
  if (updates) args.push('--update-manifest=' + updates);
  if (evidence) args.push('--reject-confirmation=' + evidence);
  if (report) args.push('--upgrade-report=' + report);
  let child;
  if (windows) {
    args.push('--user-data-dir=' + profile);
    const launch = `
      $ErrorActionPreference = 'Stop'
      [Console]::InputEncoding = [Text.Encoding]::UTF8
      $launch = [Console]::ReadLine() | ConvertFrom-Json
      $process = Start-Process -FilePath $launch.entry -ArgumentList $launch.args -PassThru -WindowStyle Hidden
      if (!$process.WaitForExit(120000)) { $process.Kill(); exit 1 }
      exit $process.ExitCode`;
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', launch], {
      cwd: home, stdio: ['pipe', 'inherit', 'inherit'], env: { ...process.env, USERPROFILE: home },
    });
    child.stdin.end(JSON.stringify({ entry, args: args.map(arg => '"' + arg + '"') }) + '\n');
  } else {
    child = spawn(entry, args, {
      stdio: 'inherit', timeout: 120000, env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config') },
    });
  }
  const exit = once(child, 'exit');
  const page = await connect(child, activePort);
  rmSync(activePort, { force: true });
  return { page, exit, reconnect: () => connect(child, activePort, 75000), async close() {
    await page.close();
    const [code] = await exit;
    assert.equal(code, 0);
  } };
}

async function connect(child, activePort, timeout = 30000) {
  const deadline = Date.now() + timeout;
  let port, endpoint;
  while (!endpoint) {
    if (child.exitCode !== null || child.signalCode || Date.now() > deadline) throw new Error('无法从图形入口启动：' + activePort);
    await delay(100);
    try {
      [port, endpoint] = readFileSync(activePort, 'utf8').trim().split(/\r?\n/);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'EBUSY') throw error;
    }
  }
  const browser = await chromium.connectOverCDP('ws://127.0.0.1:' + port + endpoint, { timeout: 30000 });
  const [context] = browser.contexts();
  context.setDefaultTimeout(30000);
  const page = context.pages()[0] ?? await context.waitForEvent('page');
  await page.bringToFront();
  return page;
}
