const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { unpackServer } = require('./fixtures/unpack-server.cjs');

const example = join(__dirname, '../src/examples/server');
const fromExample = createRequire(join(example, 'package.json'));
const { packServer } = fromExample('@rain-noyau/server/pack');
const framework = fromExample('@rain-noyau/server/package.json').version;
const windows = process.platform === 'win32';

test('不能让产品资源中的 node_modules 覆盖清单锁定的运行依赖', t => {
  const project = mkdtempSync(join(example, 'pack-'));
  t.after(() => rmSync(project, { recursive: true, force: true, maxRetries: 3 }));
  writeFileSync(join(project, 'package.json'), JSON.stringify({
    version: '1.0.0', dependencies: { '@rain-noyau/server': framework },
  }));
  const other = join(project, 'lib/node_modules/@rain-noyau/server');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'package.json'), '{"version":"9.9.9"}');
  writeFileSync(join(project, 'lib/serve.cjs'), "require('@rain-noyau/server')");
  assert.throws(() => packServer({
    project, product: 'hello', entry: 'lib/serve.cjs', files: ['lib'], output: join(project, 'out'),
  }), /node_modules/);
});

test('独立 Server 清单与解压后实际运行的产品、Node.js 和框架版本一致', t => {
  const project = mkdtempSync(join(example, 'pack-'));
  const root = mkdtempSync(join(tmpdir(), 'noyau server '));
  t.after(() => {
    for (const dir of [project, root]) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  writeFileSync(join(project, 'package.json'), JSON.stringify({
    version: '1.2.3', dependencies: { '@rain-noyau/server': framework, editor: '1.0.0' },
  }));
  const editor = join(project, 'editor');
  mkdirSync(join(editor, 'dist'), { recursive: true });
  mkdirSync(join(project, 'node_modules'));
  symlinkSync(editor, join(project, 'node_modules/editor'), windows ? 'junction' : 'dir');
  writeFileSync(join(editor, 'package.json'), '{"version":"1.0.0","main":"index.js"}');
  writeFileSync(join(editor, 'dist/index.js'), 'module.exports = require("./helper")');
  writeFileSync(join(editor, 'dist/helper.js'), 'module.exports = "编辑器"');
  if (windows) writeFileSync(join(editor, 'index.js'), 'module.exports = require("./dist")');
  else symlinkSync('dist/index.js', join(editor, 'index.js'));
  mkdirSync(join(project, 'ui'));
  writeFileSync(join(project, 'ui/title.txt'), '产品页面');
  writeFileSync(join(project, 'server.cjs'), `
    const { serve } = require('@rain-noyau/server');
    console.log(JSON.stringify({
      version: require('./package.json').version,
      noyauVersion: require('@rain-noyau/server/package.json').version,
      nodeVersion: process.versions.node, arch: process.arch,
      title: require('node:fs').readFileSync(__dirname + '/ui/title.txt', 'utf8'),
      api: typeof serve, args: process.argv.slice(2), editor: require('editor'),
    }));
  `);
  const output = join(root, 'out');
  const options = { project, product: 'hello', entry: 'server.cjs', files: ['ui'], output };
  if (windows) {
    const alias = join(editor, 'current');
    symlinkSync(join(editor, 'dist'), alias, 'junction');
    assert.throws(() => packServer(options), /链接/);
    rmSync(alias);
  }
  const manifest = packServer(options);
  renameSync(editor, join(project, 'offline'));
  const { item, entry } = unpackServer(output, root, { product: 'hello', version: '1.2.3', noyauVersion: framework });
  assert.deepEqual(manifest, [item]);
  const result = execFileSync(windows ? process.env.ComSpec : entry,
    windows ? ['/d', '/c', entry, 'data dir', '0'] : ['data dir', '0'],
    { cwd: root, env: { PATH: '', SystemRoot: process.env.SystemRoot } });
  assert.deepEqual(JSON.parse(result), {
    version: '1.2.3', noyauVersion: framework, nodeVersion: process.versions.node, arch: process.arch,
    title: '产品页面', api: 'function', args: ['data dir', '0'], editor: '编辑器',
  });
});
