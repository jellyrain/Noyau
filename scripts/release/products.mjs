import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { productVersion, sha256 as fileHash } from '../../src/packages/core/artifact.ts';

export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const text = value => typeof value === 'string' && value.trim().length > 0;

export function verifyRecord(record, label) {
  assert.equal(record?.status, 'passed', label);
  assert.ok(text(record.operation) && text(record.expected), label + ' 操作和预期');
  assert.equal(record.actual, record.expected, label + ' 实测');
}

function verifyScenarios(row, previous) {
  const { file, entry, format, records, version } = row;
  const server = row.runtime === 'server';
  const stages = { save: version, upgrade: version, rollback: previous, cleanup: version };
  assert.ok(text(entry), file + ' 原入口');
  const parts = entry.replaceAll('\\', '/').split('/');
  if (server) {
    assert.equal(parts.at(-1), row.platform === 'windows' ? 'serve.cmd' : 'serve', file + ' 原命令');
    assert.ok(Number.isInteger(row.port) && row.port > 0 && row.port < 65536, file + ' 端口');
    Object.assign(stages, { running: previous, held: previous, prepare: previous, restart: previous });
  } else {
    const suffix = { zip: '.exe', exe: '.lnk', 'tar.gz': '' }[format];
    assert.equal(parts.at(-1), row.product + suffix, file + ' 原入口');
    if (format !== 'exe') assert.equal(parts.at(-2), row.product, file + ' 原程序目录');
    stages.switch = previous;
  }
  for (const [id, expected] of Object.entries(stages)) {
    const record = records.find(item => item.id === id);
    verifyRecord(record, file + ' ' + id);
    if (server) {
      assert.ok(text(record.log), file + ' 启动日志');
      if (id === 'upgrade') assert.equal(record.listeningAfterUpdate, false, file + ' update 返回后仍在监听');
    }
    assert.equal(record.version, expected, file + ' 实际版本 ' + id);
  }
  assert.equal(records.length, Object.keys(stages).length, file);
}

function verifyHandoffs({ files, handoffs, commit }) {
  let count = 0;
  for (const app of files.filter(row => row.runtime === 'desktop')) {
    const server = files.find(row => row.runtime === 'server' && row.product === app.product &&
      row.version === app.version && row.platform === app.platform && row.arch === app.arch);
    if (!server) continue;
    const direction = (from, to) => {
      const label = from + ' → ' + to;
      const record = handoffs.find(item => item.from === from && item.to === to);
      verifyRecord(record, label);
      assert.equal(record.commit, commit, label);
      assert.ok(text(record.directory), label + ' 资料目录');
      count++;
      return record;
    };
    const forward = direction(app.file, server.file);
    const reverse = direction(server.file, app.file);
    assert.equal(reverse.directory, forward.directory, app.file + ' 资料目录');
    assert.notEqual(reverse.actual, forward.actual, app.file + ' 交接后改写');
  }
  assert.equal(handoffs.length, count, '多余的交接记录');
}

export function verifyProducts(products, input, locked, download) {
  const originals = new Map();
  const manifest = [];
  for (const { product, version, previous, targets } of products) {
    assert.match(product, /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
    for (const value of [version, previous]) assert.match(value, productVersion);
    assert.notEqual(version, previous, product);
    assert.ok(targets.length, product);
    for (const { runtime, platform, arch, format, artifact } of targets) {
      assert.ok(['windows', 'ubuntu'].includes(platform) && ['x64', 'arm64'].includes(arch), product);
      assert.ok(['desktop', 'server'].includes(runtime), product);
      const windows = platform === 'windows';
      const formats = windows ? (runtime === 'server' ? ['zip'] : ['zip', 'exe']) : ['tar.gz'];
      assert.ok(formats.includes(format), product);
      const file = [product, version, runtime, platform, arch].join('-') + '.' + format;
      assert.ok(!originals.has(file), file + ' 重复声明');
      const row = input.files.find(item => item.file === file);
      assert.equal(row?.commit, input.commit, file + ' 候选提交');
      const { environment } = row;
      assert.equal(environment.arch, arch, file);
      assert.match(environment.system, windows ? /^Windows 11\b/ : /^Ubuntu 24\.04\b/, file);
      assert.equal(environment.runner, windows ? (arch === 'x64' ? 'local' : 'windows-11-arm')
        : (arch === 'x64' ? 'ubuntu-24.04' : 'ubuntu-24.04-arm'), file);
      const dir = download(artifact);
      const entries = JSON.parse(readFileSync(join(dir, 'manifest.json')));
      const matches = entries.filter(item => item.file === file);
      assert.equal(matches.length, 1, file + ' 清单');
      const path = join(dir, file);
      const sha = fileHash(path);
      assert.equal(matches[0].sha256?.toLowerCase(), sha, file + ' SHA-256 清单');
      assert.equal(row.sha256?.toLowerCase(), sha, file + ' SHA-256 现场记录');
      for (const [key, value] of Object.entries({ product, version, runtime, platform, arch, format, noyauVersion: locked, file })) {
        const label = file + ' ' + key;
        assert.equal(matches[0][key], value, label + ' 清单');
        assert.equal(row[key], value, label + ' 现场记录');
      }
      verifyScenarios(row, previous);
      originals.set(file, path);
      manifest.push(matches[0]);
    }
  }
  assert.equal(input.files.length, originals.size, '未声明或重复的文件');
  verifyHandoffs(input);
  return { originals, manifest };
}
