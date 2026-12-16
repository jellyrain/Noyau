import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acceptanceReport, frameworkPackages } from '../../tests/acceptance.cjs';
import { sha256, text, verifyProducts, verifyRecord } from './products.mjs';

const read = file => JSON.parse(readFileSync(file));
const platforms = [['windows-2025', 'Windows'], ['ubuntu-24.04', 'Linux']];

function verifyX64(report, runner, { url, commit, product, version }, names) {
  assert.equal(report.commit, commit, 'x64 候选提交');
  assert.equal(report.runUrl, url, 'x64 运行链接');
  assert.equal(report.product, product, 'x64 最小笔记版本');
  assert.equal(report.locked, version, 'x64 锁定版本');
  assert.equal(report.environment.arch, 'x64');
  assert.equal(report.environment.runner, runner, 'x64 运行端');
  assert.ok(report.environment.system, 'x64 系统');
  for (const name of names) {
    assert.equal(report.versions[name], version, 'x64 ' + name);
  }
  const { groups, counts } = report;
  for (const field of ['failed', 'skipped', 'cancelled', 'todo']) assert.equal(counts[field], 0, 'x64 ' + field);
  const checked = acceptanceReport(Object.values(groups).flat(), counts);
  assert.ok(report.passed === true && checked.passed, 'x64 验收记录未通过');
  assert.deepEqual(groups, checked.groups, 'x64 分组不符');
}

function verifyPackages(dir, version, names) {
  const packages = read(join(dir, 'manifest.json'));
  const expected = names.map(name => '@rain-noyau/' + name);
  assert.deepEqual(packages.map(pkg => pkg.name).sort(), expected, 'npm 框架包清单');
  return packages.map(pkg => {
    assert.equal(pkg.version, version, 'npm ' + pkg.name);
    assert.equal(pkg.file, pkg.name.slice(1).replace('/', '-') + '-' + version + '.tgz', 'npm 文件名');
    const data = readFileSync(join(dir, pkg.file));
    assert.equal(pkg.integrity, 'sha512-' + createHash('sha512').update(data).digest('base64'), 'npm ' + pkg.file);
    return { ...pkg, sha256: sha256(data) };
  });
}

function verifyQQ(qq, { commit, product, version }) {
  assert.equal(qq?.commit, commit, 'QQ 候选提交');
  assert.equal(qq.product, product, 'QQ 产品版本');
  assert.equal(qq.noyauVersion, version, 'QQ 框架版本');
  assert.ok(text(qq.environment), 'QQ 实测环境');
  const ids = ['desktop/friend', 'desktop/group', 'server/friend', 'server/group'];
  assert.equal(qq.records?.length, ids.length, 'QQ 真实会话');
  const targets = new Map();
  for (const id of ids) {
    const record = qq.records.find(row => row.id === id);
    verifyRecord(record, 'QQ ' + id);
    const [host, target] = id.split('/');
    const [event, recipient, timestamp] = record.actual.split(' · ');
    assert.equal(event, (host === 'desktop' ? '桌面 App' : '独立 Server') + ' 已导出 1 条记录', 'QQ 发送端');
    assert.match(recipient, target === 'friend' ? /^好友 \S+$/ : /^群 \S+$/, 'QQ 会话目标');
    if (targets.has(target)) assert.equal(recipient, targets.get(target), 'QQ 换端目标');
    targets.set(target, recipient);
    assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/.test(timestamp) && Number.isFinite(Date.parse(timestamp)), 'QQ 导出时间');
    assert.equal(record.receipt, '渠道已接受', 'QQ 回执');
    assert.ok(text(record.message_id), 'QQ 消息编号');
    assert.equal(record.afterHandoff, record.message_id, 'QQ 换端查询');
    assert.equal(record.copies, 1, 'QQ 会话中消息条数');
  }
  assert.equal(new Set(qq.records.map(row => row.actual)).size, 4, 'QQ 可辨消息');
}

function taggedCandidate(git, tag, before) {
  const parents = git('show', '-s', '--format=%P', 'HEAD').split(' ');
  assert.ok(parents.length === 2 && parents[0] === before, '必须从本次推送前的 main 合并候选提交');
  const ref = 'refs/tags/' + tag;
  const commit = git('rev-parse', '--verify', ref + '^{commit}');
  assert.equal(parents[1], commit, '合并的提交与标签不符');
  assert.equal(git('rev-parse', 'HEAD^{tree}'), git('rev-parse', commit + '^{tree}'), '合并文件树已改变');
  const annotation = JSON.parse(git('for-each-ref', '--format=%(contents)', ref));
  return { ...annotation, commit };
}

export function candidate(mode, source, output, { root, gh }) {
  const names = frameworkPackages(root);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  assert.ok(['check', 'tag', 'restore'].includes(mode));
  const { version } = read(join(root, 'src/packages/core/package.json'));
  const { version: product } = read(join(root, 'src/examples/notes/package.json'));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const tag = 'v' + version;
  const { commit, input, digest, attempt } = mode === 'restore'
    ? taggedCandidate(git, tag, source)
    : { commit: git('rev-parse', 'HEAD'), input: source };
  assert.equal(input.commit, commit, '候选提交');
  assert.ok(Number.isSafeInteger(input.run) && input.run > 0);
  const id = String(input.run);
  const args = ['run', 'view', id, '--json', 'headSha,headBranch,event,conclusion,workflowName,url,attempt,jobs'];
  if (mode === 'restore') {
    assert.ok(Number.isSafeInteger(attempt) && attempt > 0, '标签缺少验收尝试编号');
    args.push('--attempt', String(attempt));
  }
  const run = JSON.parse(gh(...args));
  assert.equal(run.event, 'push');
  assert.equal(run.workflowName, '框架包发布');
  assert.equal(run.headBranch, 'codex/release-' + version);
  assert.equal(run.headSha, commit);
  assert.equal(run.conclusion, 'success');
  const url = run.url.replace(/\/attempts\/\d+$/, '') + '/attempts/' + run.attempt;
  const context = { url, commit, product, version };
  const temp = mkdtempSync(join(tmpdir(), 'noyau-evidence-'));
  try {
    const reports = [];
    for (const [os, runner] of platforms) {
      for (const name of [os + ' x64 · 最小笔记', os + ' x64 · npm 发布包读写']) {
        assert.ok(run.jobs.some(job => (job.name === name || job.name.endsWith(' / ' + name)) && job.conclusion === 'success'), name);
      }
      const name = 'notes-acceptance-' + os + '-x64-' + commit + '-' + run.attempt;
      gh('run', 'download', id, '--name', name, '--dir', join(temp, os));
      const report = read(join(temp, os, 'acceptance.json'));
      verifyX64(report, runner, context, names);
      reports.push(report);
    }
    verifyQQ(input.qq, context);
    const npm = join(temp, 'npm');
    gh('run', 'download', id, '--name', 'npm-' + id + '-' + run.attempt, '--dir', npm);
    const packages = verifyPackages(npm, version, names);
    const products = read(join(root, 'scripts/release/products.json'));
    const downloads = new Map();
    const { originals, manifest } = verifyProducts(products, input, version, name => {
      assert.match(name, /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
      if (!downloads.has(name)) {
        const dir = join(temp, 'product-' + downloads.size);
        gh('run', 'download', id, '--name', name, '--dir', dir);
        downloads.set(name, dir);
      }
      return downloads.get(name);
    });
    const evidence = { ...input, url, version, products, manifest, packages, x64: reports };
    const contents = JSON.stringify(evidence, null, 2) + '\n';
    const hash = sha256(contents);
    if (mode === 'restore') assert.equal(hash, digest, tag + ' 验收摘要不符');
    mkdirSync(output, { recursive: false });
    for (const [file, path] of originals) copyFileSync(path, join(output, file));
    for (const pkg of packages) copyFileSync(join(npm, pkg.file), join(output, pkg.file));
    writeFileSync(join(output, 'manifest.json'), JSON.stringify(packages, null, 2) + '\n');
    writeFileSync(join(output, 'acceptance.json'), contents);
    if (mode === 'tag') {
      git('diff', '--quiet', 'HEAD', '--');
      execFileSync('git', ['tag', '-a', tag, commit, '--cleanup=verbatim', '-F', '-'], {
        cwd: root, input: JSON.stringify({ input, attempt: run.attempt, digest: hash }) + '\n',
      });
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [mode, source, output] = process.argv.slice(2);
  const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' });
  candidate(mode, mode === 'restore' ? source : read(source), output, { root: process.cwd(), gh });
  console.log('候选验收通过，清单与原件位于', output);
}
