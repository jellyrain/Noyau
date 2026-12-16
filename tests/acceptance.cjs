const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { globSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');
const { run } = require('node:test');
const { spec } = require('node:test/reporters');
const { isDeepStrictEqual } = require('node:util');
const { prefix } = require('./fixtures/acceptance.cjs');
const samples = require('./fixtures/history/samples.json');

const hosts = ['desktop', 'server'];
const required = {
  '同源页面与任务': hosts.map(host => `export/${host}`),
  '独占与双向交接': hosts.map(host => `handoff/${host}`),
  '保存与任务中断': hosts.flatMap(host => [
    ...hosts.map(reader => `save/${host}/${reader}`),
    `task/${host}/safe`, `task/${host}/manual`,
  ]),
  '局域网与临时 key': ['lan/export', 'lan/key'],
  '旧样本导入与迁移': hosts.flatMap(host => [
    ...samples.flatMap(sample => [sample.directory, ...sample.exports.map(file => file.path)])
      .map(source => `history/${host}/${source}`),
    `migration/${host}/第二步中`, `migration/${host}/安装中`,
  ]),
  '升级与回档': hosts.flatMap(host => [`upgrade/${host}`, `rollback/${host}`]),
};

function acceptanceReport(records, counts) {
  const byId = new Map(records.map(record => [record.id, record]));
  const missing = {};
  const groups = {};
  for (const [group, ids] of Object.entries(required)) {
    const absent = ids.filter(id => !byId.has(id));
    if (absent.length) missing[group] = absent;
    groups[group] = ids.map(id => byId.get(id)).filter(Boolean);
  }
  const passed = counts?.passed > 0 && !counts.failed && !counts.cancelled && !counts.skipped && !counts.todo &&
    !Object.keys(missing).length && records.length === Object.values(required).flat().length &&
    records.every(({ operation, expected, actual }) => operation && expected !== undefined && isDeepStrictEqual(expected, actual));
  return { passed, counts, missing, groups };
}

function frameworkPackages(root) {
  const packages = [];
  const directory = join(root, 'src/packages');
  for (const file of globSync('*/package.json', { cwd: directory })) {
    const manifest = JSON.parse(readFileSync(join(directory, file), 'utf8'));
    if (manifest.private || !manifest.name.startsWith('@rain-noyau/')) continue;
    const name = manifest.name.slice('@rain-noyau/'.length);
    assert.equal(join(name, 'package.json'), file);
    packages.push(name);
  }
  return packages.sort();
}
module.exports = { acceptanceReport, frameworkPackages };

function candidate() {
  const { GITHUB_ACTIONS, GITHUB_SHA, GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, RUNNER_OS } = process.env;
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.equal(process.arch, 'x64');
  let runUrl = null;
  if (GITHUB_ACTIONS) {
    assert.equal(commit, GITHUB_SHA);
    assert.ok(GITHUB_SERVER_URL && GITHUB_REPOSITORY && GITHUB_RUN_ID && GITHUB_RUN_ATTEMPT);
    runUrl = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT}`;
  }
  const packages = frameworkPackages(join(__dirname, '..'));
  const versions = Object.fromEntries(packages.map(name => [name, require(`../src/packages/${name}/package.json`).version]));
  const locked = require('../src/examples/desktop/package.json').dependencies['@rain-noyau/desktop'].replace(/^workspace:/, '');
  for (const version of Object.values(versions)) assert.equal(version, locked);
  return {
    commit, runUrl, product: require('../src/examples/notes/package.json').version, locked, versions,
    environment: { system: os.version(), release: os.release(), arch: process.arch, node: process.version, runner: RUNNER_OS ?? 'local' },
  };
}

if (require.main === module) {
  const context = candidate();
  const records = [];
  const files = globSync('*.test.cjs', { cwd: __dirname }).map(file => join(__dirname, file));
  const tests = run({ files, concurrency: process.platform === 'win32' ? 2 : true });
  process.exitCode = 1;
  tests.on('test:diagnostic', ({ message }) => {
    if (message.startsWith(prefix)) records.push(JSON.parse(message.slice(prefix.length)));
  });
  tests.on('test:summary', ({ file, counts, success }) => {
    if (file) return;
    const report = acceptanceReport(records, counts);
    report.passed &&= success;
    mkdirSync('dist', { recursive: true });
    writeFileSync('dist/acceptance.json', JSON.stringify({ ...context, ...report }, null, 2) + '\n');
    if (report.passed) process.exitCode = 0;
    else console.error('双 x64 验收未通过，缺少的记录', report.missing);
  });
  tests.compose(spec).pipe(process.stdout);
}
