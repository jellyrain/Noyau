const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { createServer } = require('node:net');
const { machine, tmpdir, version: osVersion } = require('node:os');
const { join, resolve } = require('node:path');
const { createInterface } = require('node:readline');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');
const { serverCommand, unpackServer } = require('./fixtures/unpack-server.cjs');

const example = resolve(__dirname, '../src/examples/server');
const windows = process.platform === 'win32';

test('解压独立 Server，在本机产品页保存，前台停服后从原命令更新和恢复', async t => {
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
  const port = await idlePort();
  let actual;
  for (const reopening of [false, true]) {
    const server = await start(root, entry, version, port);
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
  const upgrade = await verifyUpgrade(root, entry, item, expected, port, output);
  const record = { ...item, system, entry, urls, expected, actual, upgrade };
  writeFileSync(archive + '.json', JSON.stringify(record, null, 2) + '\n');
});

function packUpdate(output, version) {
  const load = createRequire(join(example, 'package.json'));
  const project = mkdtempSync(join(example, 'update-'));
  try {
    writeFileSync(join(project, 'package.json'), JSON.stringify({ ...load('./package.json'), version }));
    copyFileSync(join(example, 'product.cjs'), join(project, 'product.cjs'));
    copyFileSync(join(__dirname, 'fixtures/server-v2.cjs'), join(project, 'server.cjs'));
    return load('@rain-noyau/server/pack').packServer({
      project, output, product: 'notes', entry: 'server.cjs', files: ['product.cjs'], upgrade: { directory: '.noyau/notes' },
    })[0];
  } finally { rmSync(project, { recursive: true, force: true, maxRetries: 3 }); }
}

async function idlePort(requested = 0) {
  const probe = createServer();
  probe.listen(requested, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function verifyUpgrade(root, entry, item, saved, port, output) {
  const updates = join(output, 'updates');
  const update = packUpdate(updates, '0.2.0');
  const command = windows ? 'notes\\update.cmd' : './notes/update';
  const manifest = join(updates, 'manifest.json');
  const records = [];
  function prepare(path = manifest, failure) {
    const result = spawnSync(...serverCommand(command, [path]), {
      cwd: root, windowsHide: true, encoding: 'utf8', timeout: 60000,
    });
    if (failure) {
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, failure);
    } else assert.equal(result.status, 0, result.stderr);
    return result.stdout + result.stderr;
  }
  async function verify(server, stage, expected, message) {
    assert.equal(server.url, 'http://127.0.0.1:' + port);
    const response = await fetch(server.url + '/api/modules/notes/get', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(response.status, 200);
    const { data: [{ title, body }], version } = await response.json();
    assert.equal(version, item.noyauVersion);
    assert.deepEqual({ title, body }, expected);
    assert.ok(server.log.includes(join(root, 'data dir')));
    records.push({ stage, port, message, log: server.log, expected, actual: { title, body } });
  }
  async function reopen(stage, message, recovery) {
    await idlePort(port);
    const server = await start(root, entry, item.version, port);
    try {
      if (recovery) assert.match(server.log, recovery);
      assert.match(server.log, /资料版本 v1/);
      await verify(server, stage, saved, message);
    } finally { await server.stop(); }
  }
  const busy = /资料目录正在使用/;
  const running = await start(root, entry, item.version, port);
  try {
    await verify(running, 'Server 运行时拒绝更新', saved, prepare(manifest, busy));
  } finally { await running.stop(); }
  const { electron } = require('./fixtures/run-host.cjs');
  const desktop = [join(__dirname, 'fixtures/desktop-holds-server.cjs'), command, manifest];
  const held = execFileSync(windows ? electron : 'xvfb-run', windows ? desktop : ['-a', electron, '--no-sandbox', ...desktop],
    { cwd: root, timeout: 60000, encoding: 'utf8' });
  assert.match(held, busy);
  await reopen('桌面 App 持有资料目录时拒绝更新', held);
  const bad = join(root, 'bad.json');
  copyFileSync(join(updates, update.file), join(root, update.file));
  writeFileSync(bad, JSON.stringify([{ ...update, sha256: '0'.repeat(64) }]));
  await reopen('更新包损坏', prepare(bad, /SHA-256/), /已恢复程序/);
  await interrupt(root, command, [manifest], '准备更新');
  await reopen('更新中断', '准备更新', /检查候选程序.*已恢复程序/);
  const declined = prepare();
  writeFileSync(join(root, 'scenario'), '拒绝就绪');
  await reopen('产品拒绝就绪后自动提供旧版服务', declined, /首次启动.*已恢复程序/);
  assert.ok(records.at(-1).log.includes('产品拒绝就绪：新版正文：' + saved.body));
  rmSync(join(root, 'scenario'));
  const interrupted = prepare();
  await idlePort(port);
  await interrupt(root, entry, ['data dir', String(port)], '首次启动');
  await reopen('记下成功前中断', interrupted, /首次启动.*已恢复程序/);
  await reopen('恢复后再次启动', '未重试升级');
  const message = prepare();
  await idlePort(port);
  const server = await start(root, entry, update.version, port);
  const migrated = { ...saved, body: '新版正文：' + saved.body };
  try {
    assert.match(server.log, /升级成功.*资料版本 v2/);
    await verify(server, '正常升级', migrated, message);
  } finally { await server.stop(); }
  const cleanup = packUpdate(join(updates, 'cleanup'), '0.2.1');
  const ready = prepare(join(updates, 'cleanup/manifest.json'));
  await idlePort(port);
  await interrupt(root, entry, ['data dir', String(port)], '清理保护点');
  const resumed = await start(root, entry, cleanup.version, port);
  const final = { ...migrated, body: '停服时保存的笔记' };
  try {
    assert.match(resumed.log, /升级成功.*清理/);
    await verify(resumed, '成功后清理中断', migrated, ready);
    for (const name of ['previous', 'candidate', 'packages']) assert.ok(!existsSync(join(root, 'notes/.noyau-upgrade', name)));
    const saving = fetch(resumed.url + '/api/modules/notes/update', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ where: {}, changes: final }),
    });
    for (let i = 0; !existsSync(join(root, 'saving')); i++) {
      assert.ok(i < 300, '未开始保存');
      await delay(30);
    }
    const stopping = resumed.stop();
    try {
      for (let i = 0; ; i++) {
        try { await idlePort(port); break; } catch (error) {
          if (error.code !== 'EADDRINUSE' || i >= 300) throw error;
          await delay(30);
        }
      }
    } finally { writeFileSync(join(root, 'finish'), ''); }
    assert.equal((await saving).status, 200);
    await stopping;
  } finally { await resumed.kill(); }
  const reopened = await start(root, entry, cleanup.version, port);
  try { await verify(reopened, 'Ctrl+C 等待在途写入后重开', final); }
  finally { await reopened.stop(); }
  return { update, cleanup, command, records };
}

function foreground(root, entry, args) {
  const child = spawn(...serverCommand(entry, args), {
    cwd: root, windowsHide: true, detached: !windows,
    env: { PATH: '', SystemRoot: process.env.SystemRoot, HOME: root, USERPROFILE: root },
  });
  const exit = once(child, 'close');
  child.stderr.pipe(process.stderr);
  const lines = createInterface({ input: child.stdout });
  function terminate() {
    if (!child.pid || child.exitCode !== null || child.signalCode) return;
    if (windows) execFileSync('taskkill', ['/pid', child.pid, '/t', '/f'], { windowsHide: true });
    else process.kill(-child.pid, 'SIGKILL');
  }
  return { child, lines, exit, terminate, async kill() { terminate(); await exit; } };
}

async function interrupt(root, entry, args, stage) {
  writeFileSync(join(root, 'scenario'), stage);
  const { lines, terminate, kill } = foreground(root, entry, args);
  const timer = setTimeout(terminate, 60000);
  try {
    for await (const line of lines) if (line === stage) return;
    assert.fail('未到达中断时点：' + stage);
  } finally {
    clearTimeout(timer);
    await kill();
    rmSync(join(root, 'scenario'));
  }
}

async function start(root, entry, version, port) {
  const { child, lines, exit, terminate, kill } = foreground(root, entry, ['data dir', String(port)]);
  let log = '';
  child.stderr.setEncoding('utf8').on('data', text => { log += text; });
  let stopped = false;
  lines.on('line', line => { if (line === '已停服') stopped = true; });
  let started = false;
  const startup = setTimeout(terminate, 60000);
  try {
    for await (const line of lines) {
      log += line + '\n';
      if (line === `notes ${version} · Node.js ${process.versions.node} · ${process.arch}`) started = true;
      if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(line)) continue;
      assert.ok(started, '启动日志中的产品版本、Node.js 版本或架构与清单不符');
      return { url: line, stop, log, kill };
    }
    throw new Error('独立 Server 未输出本机地址');
  } catch (error) {
    terminate();
    throw error;
  } finally { clearTimeout(startup); }

  async function stop() {
    const timer = setTimeout(terminate, 15000);
    try {
      if (windows) {
        execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
          join(__dirname, 'fixtures/interrupt-server.ps1'), child.pid, join(root, 'notes/node.exe')]);
      } else process.kill(-child.pid, 'SIGINT');
      const [code] = await exit;
      assert.equal(code, 0);
      assert.ok(stopped, 'Server 应在释放资料目录后报告已停服');
    } finally {
      clearTimeout(timer);
      terminate();
    }
  }
}
