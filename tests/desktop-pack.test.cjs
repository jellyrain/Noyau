const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const test = require('node:test');

const example = join(__dirname, '../src/examples/desktop');
const fromExample = createRequire(join(example, 'package.json'));
const { packDesktop } = fromExample('@rain-noyau/desktop/pack');

test('将共享依赖移到发布包顶层后，仍加载它在产品中使用的版本', t => {
  const project = mkdtempSync(join(example, 'pack-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  function writeModule(path, version, dependencies, code) {
    const directory = join(project, path);
    mkdirSync(directory, { recursive: true });
    const manifest = { version, dependencies };
    if (path === '.') manifest.imports = { '#editor': 'notes' };
    writeFileSync(join(directory, 'package.json'), JSON.stringify(manifest));
    writeFileSync(join(directory, 'index.js'), code);
  }
  const desktop = fromExample('@rain-noyau/desktop/package.json').version;
  writeModule('.', '1.0.0', { '@rain-noyau/desktop': desktop, notes: '1', storage: '1' },
    "module.exports = [require('storage'), require('#editor')]");
  writeModule('node_modules/storage', '1.0.0', {}, 'module.exports = 1');
  writeModule('node_modules/notes', '1.0.0', { editor: '1', storage: '2' }, "module.exports = require('editor')");
  writeModule('node_modules/notes/node_modules/editor', '1.0.0', { storage: '2' }, "module.exports = require('storage')");
  writeModule('node_modules/notes/node_modules/storage', '2.0.0', {}, 'module.exports = 2');
  assert.deepEqual(require(project), [1, 2]);
  const output = join(project, 'out');
  const format = process.platform === 'win32' ? 'zip' : 'tar.gz';
  const [item] = packDesktop({ project, output, product: 'sample', entry: 'index.js', formats: [format] });
  execFileSync('tar', ['-xf', join(output, item.file), '-C', output, 'sample/resources/app']);
  assert.deepEqual(require(join(output, 'sample/resources/app')), [1, 2]);
});

test('打包前检查入口、格式和实际框架版本，失败保留已有的交付文件', t => {
  const project = mkdtempSync(join(example, 'pack-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const output = join(project, 'out');
  const options = { project, output, product: 'sample', entry: 'main.cjs' };
  writeFileSync(join(project, 'package.json'), JSON.stringify({
    version: '1.2.3', dependencies: { '@rain-noyau/desktop': '9.9.9' },
  }));
  writeFileSync(join(project, options.entry), '');
  assert.throws(() => packDesktop({ ...options, formats: [] }), /格式/);
  assert.throws(() => packDesktop({ ...options, entry: '../index.cjs' }), /入口/);
  assert.throws(() => packDesktop({ ...options, entry: join(project, 'main.cjs') }), /入口/);
  assert.throws(() => packDesktop(options), /框架版本/);
  assert.equal(existsSync(output), false);
  mkdirSync(output);
  const previous = join(output, 'manifest.json');
  writeFileSync(previous, '上一批');
  assert.throws(() => packDesktop(options), /已存在/);
  assert.equal(readFileSync(previous, 'utf8'), '上一批');
});
