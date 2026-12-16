const assert = require('node:assert/strict');
const { execFile, execFileSync } = require('node:child_process');
const { copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { load, packFixture, pkg } = require('./fixtures/desktop-update.cjs');
const { packDesktop } = load('@rain-noyau/desktop/pack');

function pack(output, version) {
  return packFixture(output, { ...pkg, version }, options => {
    for (const name of ['portable-notes.cjs', 'notes-v2.cjs']) {
      copyFileSync(join(__dirname, 'fixtures', name), join(options.project, name));
    }
    const [item] = packDesktop({ ...options, entry: 'portable-notes.cjs',
      files: ['product.cjs', 'notes-v2.cjs'], upgrade: { portable: true } });
    return join(output, item.file);
  });
}

test('从发布包移动便携目录并打开副本，在新位置升级、回档并从同一入口重开', async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'noyau portable ')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const first = join(root, 'notes');
  const moved = join(root, '新位置 🌧');
  const copy = join(root, '副本');
  const windows = process.platform === 'win32';
  const start = async (folder, ...args) => {
    const report = join(root, 'result.jsonl');
    rmSync(report, { force: true });
    const entry = join(folder, 'program', windows ? 'notes.exe' : 'notes');
    if (!windows) args.push('--no-sandbox');
    try {
      await promisify(execFile)(entry, ['--result=' + report, ...args], { timeout: 90000, windowsHide: true });
    } catch (error) {
      if (existsSync(report)) t.diagnostic(readFileSync(report, 'utf8'));
      if (existsSync(report + '.error')) t.diagnostic(readFileSync(report + '.error', 'utf8'));
      throw error;
    }
    const records = readFileSync(report, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const last = records.at(-1);
    assert.equal(last.directory, join(folder, 'data'));
    assert.equal(last.browser, '便携笔记');
    assert.deepEqual(last.paths, ['browser', 'browser', 'temp', 'downloads', 'logs'].map(name => join(folder, 'runtime', name)));
    return records;
  };
  const archive = pack(join(root, 'v1'), '1.0.0');
  execFileSync('tar', ['-xf', archive, '-C', root]);
  assert.equal((await start(first, '--save=原资料'))[0].title, '原资料');
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(first, moved);
      break;
    } catch (error) {
      if (!windows || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt === 20) throw error;
      await delay(100);
    }
  }
  const pending = await start(moved, '--pick=稍后决定');
  assert.equal(pending[0].choice, '稍后决定');
  const original = await start(moved, '--pick=继续使用原资料');
  assert.equal(original[0].choice, '继续使用原资料');
  assert.equal(original[1].title, '原资料');
  cpSync(moved, copy, { recursive: true });
  const copied = await start(copy, '--pick=作为副本打开', '--save=独立副本');
  assert.equal(copied[0].choice, '作为副本打开');
  assert.equal(copied[1].title, '独立副本');
  const paused = await start(copy, '--pick=保持暂停');
  assert.equal(paused[0].choice, '保持暂停');
  assert.equal(paused[1].title, '独立副本');
  const updates = join(root, 'v2');
  pack(updates, '2.0.0');
  const install = '--update-manifest=' + join(updates, 'manifest.json');
  const rejected = join(root, 'rejected.json');
  const rollback = await start(moved, install, '--reject-confirmation=' + rejected);
  assert.ok(existsSync(rejected), JSON.stringify(rollback));
  assert.equal(JSON.parse(readFileSync(rejected, 'utf8')).actual[0].body, '新版正文：移动前保存');
  assert.ok(rollback.some(entry => /已恢复程序/.test(entry.message)));
  assert.equal(rollback.at(-1).version, '1.0.0');
  assert.equal(rollback.at(-1).body, '移动前保存');
  assert.equal((await start(moved, install)).at(-1).version, '2.0.0');
  const [reopened] = await start(moved);
  assert.equal(reopened.title, '原资料');
  assert.equal(reopened.body, '新版正文：移动前保存');
});
