const assert = require('node:assert/strict');
const { execFile, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const {
  copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync,
} = require('node:fs');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { basename, join } = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');
const { load, packFixture, pkg } = require('./fixtures/desktop-update.cjs');
const { packDesktop } = load('@rain-noyau/desktop/pack');

function pack(output, version) {
  const dependencies = { ...pkg.dependencies };
  const modules = ['updates', 'tasks', 'push'];
  for (const name of modules) dependencies['@rain-noyau/' + name] = dependencies['@rain-noyau/desktop'];
  return packFixture(output, { ...pkg, version, dependencies }, options => {
    const packages = join(options.project, 'node_modules/@rain-noyau');
    mkdirSync(packages, { recursive: true });
    for (const name of modules) symlinkSync(join(__dirname, '../src/packages', name), join(packages, name), 'junction');
    for (const file of ['install-notes.cjs', 'notes-v2.cjs']) {
      copyFileSync(join(__dirname, 'fixtures', file), join(options.project, file));
    }
    const [item] = packDesktop({ ...options, entry: 'install-notes.cjs',
      files: ['product.cjs', 'notes-v2.cjs'], upgrade: { portable: true } });
    return join(output, item.file);
  });
}

test('从可升级桌面包安装在线更新', async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'install-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const first = pack(join(root, 'v1'), '1.0.0');

  const windows = process.platform === 'win32';
  function extract(name) {
    const location = join(root, name);
    mkdirSync(location);
    execFileSync('tar', ['-xf', first, '-C', location]);
    return join(location, 'notes/program', windows ? 'notes.exe' : 'notes');
  }
  const source = createServer((request, response) => {
    if (request.url === '/manifest.json') return response.end(readFileSync(join(root, 'v2/manifest.json')));
    if (request.url === '/' + candidate) return createReadStream(join(root, 'v2', candidate)).pipe(response);
    response.writeHead(404).end();
  });
  const candidate = basename(pack(join(root, 'v2'), '2.0.0'));
  source.listen(0, '127.0.0.1');
  await once(source, 'listening');
  t.after(() => source.close());
  async function start(entry, mode) {
    const report = join(root, mode + '.jsonl');
    const args = ['--entry=' + entry, '--mode=' + mode, '--result=' + report, '--source=http://127.0.0.1:' + source.address().port + '/manifest.json'];
    if (!windows) args.push('--no-sandbox');
    try {
      await promisify(execFile)(entry, args, { timeout: 90000, windowsHide: true });
    } catch (error) {
      if (mode !== 'now' || error.killed || !Number.isInteger(error.code)) {
        if (existsSync(report)) t.diagnostic(readFileSync(report, 'utf8'));
        throw error;
      }
    }
    return readFileSync(report, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  }
  const firstEntry = extract('immediate');
  assert.deepEqual(await start(firstEntry, 'forbidden'), [{ status: 403 }]);
  const upgraded = { version: '2.0.0', title: '原笔记', body: '新版正文：原文' };
  const original = { version: '1.0.0', title: '原笔记', body: '原文' };
  const confirming = { previous: '原文', actual: '新版正文：原文', blocked: 503 };
  assert.deepEqual(await start(firstEntry, 'damaged'), [{ status: 400 }, { status: 400 }, original]);
  for (const mode of ['reject', 'interrupt']) {
    const records = await start(firstEntry, mode);
    assert.deepEqual(records[0], confirming);
    assert.match(records.find(item => item.message)?.message, /已恢复程序 1\.0\.0/, JSON.stringify(records));
    assert.deepEqual(records.find(item => item.version), original);
  }
  assert.deepEqual(await start(firstEntry, 'now'), [confirming, upgraded]);
  assert.deepEqual(await start(firstEntry, 'reopen'), [{ ...upgraded, title: '升级后保存' }]);
  const deferred = await start(extract('deferred'), 'onExit');
  const id = deferred[1].task;
  assert.ok(id);
  t.diagnostic('驻留时受理的任务和新版收到的回执：' + id);
  assert.deepEqual(deferred, [
    { when: 'onExit', version: '2.0.0' },
    { version: '1.0.0', visible: false, task: id },
    confirming,
    { delivered: id, version: '2.0.0' },
    { ...upgraded, task: { name: 'check', id, status: 'completed' }, receipt: id },
    { hidden: true, restored: true, draft: '升级后的草稿' },
  ]);
});
