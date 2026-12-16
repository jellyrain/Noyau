const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { acceptanceReport } = require('./acceptance.cjs');

const names = ['core', 'credentials', 'desktop', 'extension-contract', 'push', 'push-qq-onebot', 'server', 'tasks', 'theme', 'transfer'];
const version = '1.0.0';
const tag = 'v1.0.0';
const sha256 = data => createHash('sha256').update(data).digest('hex');
const read = file => JSON.parse(readFileSync(file));
function write(file, data) {
  writeFileSync(file, JSON.stringify(data) + '\n');
}

test('独立 npm 项目能按包名加载多季示例，依赖版本不含工作区协议', t => {
  const root = mkdtempSync(join(tmpdir(), 'noyau-consumer-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const consumer = join(root, 'consumer');
  const contract = '@rain-noyau/extension-contract';
  const source = join(__dirname, '../src/packages/extension-contract');
  const pkg = read(join(source, 'package.json'));
  write(join(root, 'manifest.json'), [{ name: contract, file: 'contract.tgz' }]);
  execFileSync(process.execPath, ['scripts/release/prepare-consumer.mjs', root, consumer], {
    cwd: join(__dirname, '..'),
  });
  const dependency = join(consumer, 'node_modules', contract);
  cpSync(join(source, 'dist'), join(dependency, 'dist'), { recursive: true });
  write(join(dependency, 'package.json'), pkg);
  const example = join(consumer, 'src/examples/series');
  const { modules: [series] } = require(join(example, 'product.cjs'));
  assert.equal(series.id, 'series');
  const { dependencies } = read(join(example, 'package.json'));
  assert.equal(dependencies[contract], pkg.version);
  assert.ok(Object.values(dependencies).every(version => !version.startsWith('workspace:')));
});

function setup(t, products = []) {
  const root = mkdtempSync(join(tmpdir(), 'noyau-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  git('config', 'user.name', 'Noyau');
  git('config', 'user.email', 'test@example.org');
  git('commit', '-qm', 'main', '--allow-empty');
  git('checkout', '-qb', 'codex/release-1.0.0');
  mkdirSync(join(root, 'scripts/release'), { recursive: true });
  write(join(root, 'scripts/release/products.json'), products);
  mkdirSync(join(root, 'src/examples/notes'), { recursive: true });
  write(join(root, 'src/examples/notes/package.json'), { version: '0.1.0' });
  const packages = names.map(name => {
    const dir = join(root, 'src/packages', name);
    mkdirSync(dir, { recursive: true });
    write(join(dir, 'package.json'), { name: '@rain-noyau/' + name, version });
    const file = 'rain-noyau-' + name + '-1.0.0.tgz';
    const integrity = 'sha512-' + createHash('sha512').update(file).digest('base64');
    return { name: '@rain-noyau/' + name, file, version, integrity };
  });
  git('add', '.');
  git('commit', '-qm', 'candidate');
  const commit = git('rev-parse', 'HEAD');
  const run = {
    headSha: commit, headBranch: 'codex/release-1.0.0', event: 'push', conclusion: 'success',
    workflowName: '框架包发布', attempt: 1, url: 'https://github.com/jellyrain/Noyau/actions/runs/42',
    jobs: [],
  };
  const qq = {
    commit, product: '0.1.0', noyauVersion: version, environment: 'Windows 11 x64，OneBot v11',
    records: ['desktop/friend', 'desktop/group', 'server/friend', 'server/group'].map((id, i) => {
      const host = i < 2 ? '桌面 App' : '独立 Server';
      const target = i % 2 ? '群 B' : '好友 A';
      const message = host + ' 已导出 1 条记录 · ' + target + ' · 2026-12-01T10:0' + Math.floor(i / 2) + ':00.000Z';
      return {
        id, status: 'passed', operation: '导出后核对真实会话', message_id: String(i + 10),
        expected: message, actual: message, receipt: '渠道已接受', afterHandoff: String(i + 10), copies: 1,
      };
    }),
  };
  const input = { commit, run: 42, qq, files: [], handoffs: [] };
  const artifacts = new Map();
  const npm = join(root, 'npm');
  mkdirSync(npm);
  artifacts.set('npm-42-1', npm);
  write(join(npm, 'manifest.json'), packages);
  for (const pkg of packages) writeFileSync(join(npm, pkg.file), pkg.file);
  const reports = [];
  for (const [os, runner] of [['windows-2025', 'Windows'], ['ubuntu-24.04', 'Linux']]) {
    run.jobs.push({ name: 'acceptance / ' + os + ' x64 · 最小笔记', conclusion: 'success' },
      { name: os + ' x64 · npm 发布包读写', conclusion: 'success' });
    const dir = join(root, os);
    mkdirSync(dir);
    artifacts.set('notes-acceptance-' + os + '-x64-' + commit + '-1', dir);
    const records = Object.values(acceptanceReport([]).missing).flat().map(id => ({
      id, operation: '从原入口读回', expected: '原笔记', actual: '原笔记',
    }));
    const counts = { passed: 80, failed: 0, skipped: 0, todo: 0, cancelled: 0 };
    reports.push(join(dir, 'acceptance.json'));
    write(reports.at(-1), {
      ...acceptanceReport(records, counts), commit, runUrl: run.url + '/attempts/1',
      product: '0.1.0', locked: version, versions: Object.fromEntries(names.map(name => [name, version])),
      environment: { system: os, runner, arch: 'x64' },
    });
  }
  function gh(...args) {
    if (args[0] === 'run' && args[1] === 'view' && args[2] === '42') {
      if (args.includes('--attempt')) {
        const attempt = Number(args[args.indexOf('--attempt') + 1]);
        return JSON.stringify({ ...run, attempt, url: run.url + '/attempts/' + attempt });
      }
      return JSON.stringify(run);
    }
    if (args[0] === 'run' && args[1] === 'download' && args[2] === '42') {
      return cpSync(artifacts.get(args[args.indexOf('--name') + 1]), args[args.indexOf('--dir') + 1], { recursive: true });
    }
    assert.fail(args.join(' '));
  }
  const output = join(root, 'release');
  const command = async (mode = 'check', dest = output, before) => {
    const { candidate } = await import('../scripts/release/candidate.mjs');
    return candidate(mode, mode === 'restore' ? before : input, dest, { root, gh });
  };
  return { git, root, commit, run, reports, command, output, npm, packages, input, artifacts };
}

test('同一候选的全部扩展包和双 x64 记录逐项复核，失败、跳过、缺项或混用其他提交均不打标签', async t => {
  const { reports, command, git, run } = setup(t);
  await command();
  for (const path of reports) {
    const original = read(path);
    for (const change of [
      r => { r.commit = 'a'.repeat(40); },
      r => { r.counts.skipped++; },
      r => { r.passed = false; },
      r => { r.versions.push = '0.1.0'; },
      r => { delete r.versions.credentials; },
      r => { r.groups['升级与回档'].pop(); },
      r => { r.groups['升级与回档'][0].actual = '不符'; },
    ]) {
      const report = structuredClone(original);
      change(report);
      write(path, report);
      await assert.rejects(command('tag'), /x64/);
    }
    write(path, original);
  }
  run.jobs[0].conclusion = 'skipped';
  await assert.rejects(command('tag'), /x64/);
  assert.equal(git('tag'), '');
});

test('发布清单绑定全部 npm 原件，QQ 必须核对四条真实会话和换端后的编号', async t => {
  const { input, npm, packages, command, output, commit } = setup(t);
  await command();
  const report = read(join(output, 'acceptance.json'));
  assert.equal(report.commit, commit);
  assert.equal(report.x64.length, 2);
  assert.deepEqual(report.qq, input.qq);
  assert.equal(report.packages.length, names.length);
  for (const { file } of packages) {
    assert.equal(report.packages.find(pkg => pkg.file === file).sha256, sha256(file));
    assert.equal(readFileSync(join(output, file), 'utf8'), file);
  }
  const qq = input.qq;
  for (const change of [
    q => { q.records.pop(); },
    q => { q.records[1].status = 'skipped'; },
    q => { q.records[0].actual = '只收到回执'; },
    q => { q.records[0].copies = 2; },
    q => { q.records[0].actual = q.records[0].expected = '导出完成 0'; },
    q => { q.records[0].message_id = ''; },
    q => { q.records[2].afterHandoff = '999'; },
    q => { q.commit = 'a'.repeat(40); },
  ]) {
    input.qq = structuredClone(qq);
    change(input.qq);
    await assert.rejects(command('tag'), /QQ/);
  }
  input.qq = qq;
  write(join(npm, 'manifest.json'), packages.slice(1));
  await assert.rejects(command('tag'), /npm/);
  write(join(npm, 'manifest.json'), packages);
  writeFileSync(join(npm, packages[0].file), '重打包');
  await assert.rejects(command('tag'), /npm/);
});

const windows = { runtime: 'desktop', platform: 'windows', arch: 'x64', format: 'zip', artifact: 'windows-desktop' };
const product = { product: 'journal', version: '2.0.0', previous: '1.5.0', targets: [windows, { ...windows, format: 'exe' }] };

function addFile(ctx, target) {
  const { input, root, artifacts, commit } = ctx;
  const { runtime, platform, arch, format, artifact } = target;
  const file = ['journal-2.0.0', runtime, platform, arch].join('-') + '.' + format;
  const dir = join(root, artifact);
  const manifest = join(dir, 'manifest.json');
  const items = artifacts.has(artifact) ? read(manifest) : [];
  mkdirSync(dir, { recursive: true });
  artifacts.set(artifact, dir);
  writeFileSync(join(dir, file), file);
  const item = { product: 'journal', version: '2.0.0', runtime, platform, arch, format, file, noyauVersion: version, sha256: sha256(file) };
  write(manifest, [...items, item]);
  const records = ['save', 'rollback', 'upgrade', 'cleanup', 'switch'].map(id => ({
    id, status: 'passed', operation: '从原入口操作 ' + id, expected: '笔记 A', actual: '笔记 A',
    version: ['save', 'upgrade', 'cleanup'].includes(id) ? '2.0.0' : '1.5.0',
  }));
  input.files.push({
    ...item, commit, records, entry: format === 'exe' ? 'Desktop/journal.lnk' : 'journal/journal.exe',
    environment: { system: 'Windows 11', runner: 'local', arch },
  });
  return file;
}

test('从产品声明逐份核对 Windows 免安装版与安装版，拒绝缺件、替换和借用其他格式的记录', async t => {
  const ctx = setup(t, [product]);
  const { input, command, output, root } = ctx;
  const [zip, exe] = product.targets.map(target => addFile(ctx, target));
  input.files[0].sha256 = input.files[0].sha256.toUpperCase();
  await command();
  assert.equal(readFileSync(join(output, exe), 'utf8'), exe);
  assert.equal(readFileSync(join(output, zip), 'utf8'), zip);
  const original = input.files;
  for (const change of [
    files => { files.pop(); },
    files => { files[1] = files[0]; },
    files => { files[1].entry = 'journal.exe'; },
    files => { files[0].entry = 'journal/current/journal.exe'; },
    files => { files[1].entry = 'Desktop/other.lnk'; },
    files => { files[1].noyauVersion = '0.1.0'; },
    files => { files[0].environment.system = 'Windows Server 2025'; },
    files => { files[0].records.pop(); },
    files => { files[0].records[0].status = 'skipped'; },
    files => { files[1].records[1].version = '2.0.0'; },
    files => { files[1].records[3].actual = '旧笔记'; },
  ]) {
    input.files = structuredClone(original);
    change(input.files);
    await assert.rejects(command('tag'), /journal/);
  }
  input.files = original;
  writeFileSync(join(root, windows.artifact, zip), '另一次构建');
  await assert.rejects(command('tag'), /SHA-256/);
});

test('Ubuntu 双端要求 Server 原命令的更新、回档和同一目录的双向交接', async t => {
  const app = { runtime: 'desktop', platform: 'ubuntu', arch: 'arm64', format: 'tar.gz', artifact: 'journal-desktop-ubuntu-24.04-arm-arm64' };
  const server = { ...app, runtime: 'server', artifact: 'server' };
  const ctx = setup(t, [{ ...product, targets: [app, server] }]);
  const { input, command, commit } = ctx;
  const from = addFile(ctx, app);
  const to = addFile(ctx, server);
  for (const row of input.files) {
    row.environment = { system: 'Ubuntu 24.04.1 LTS', arch: 'arm64', runner: 'ubuntu-24.04-arm' };
  }
  input.files[0].entry = '/opt/journal/journal';
  const file = input.files[1];
  file.entry = './journal/serve';
  file.port = 3210;
  file.records.pop();
  for (const id of ['running', 'held', 'prepare', 'restart']) {
    file.records.push({ ...file.records[1], id, operation: '从原命令重开 ' + id });
  }
  file.records.forEach(row => { row.log = '3210 ' + row.version; });
  file.records[2].listeningAfterUpdate = false;
  const record = { from, to, commit, directory: '~/.journal', status: 'passed', operation: '保存后交接', expected: 'A', actual: 'A' };
  input.handoffs = [record, { ...record, from: to, to: from, expected: 'B', actual: 'B' }];
  await command();
  const original = structuredClone(input);
  for (const change of [
    data => { data.files[0].entry = './journal/serve'; },
    data => { data.handoffs.pop(); },
    data => { data.handoffs[1].directory = '另一目录'; },
    data => { data.handoffs[1].from = from; },
    data => { data.handoffs[0].status = 'failed'; },
    data => { data.files[1].records.pop(); },
    data => { data.files[1].records[2].listeningAfterUpdate = true; },
    data => { data.files[1].records[3].log = ''; },
  ]) {
    Object.assign(input, structuredClone(original));
    change(input);
    await assert.rejects(command('tag'), /journal/);
  }
});

test('全部通过才给候选打标签，合并后按标签恢复，拒绝换批、改动合并树或沿用旧标签', async t => {
  const { git, root, commit, command, output, reports, run } = setup(t);
  const before = git('rev-parse', 'main');
  await command('tag');
  assert.equal(git('rev-parse', tag + '^{commit}'), commit);
  assert.equal(git('rev-parse', 'main'), before);
  git('checkout', '-q', 'main');
  git('merge', '--no-ff', '-qm', 'release', commit);
  run.attempt = 2;
  const restored = join(root, 'restored');
  await command('restore', restored, before);
  for (const file of ['acceptance.json', 'manifest.json', 'rain-noyau-core-1.0.0.tgz']) {
    assert.deepEqual(readFileSync(join(restored, file)), readFileSync(join(output, file)));
  }
  const report = read(reports[0]);
  report.environment.system = '另一轮验收';
  write(reports[0], report);
  await assert.rejects(command('restore', join(root, 'changed'), before), /摘要/);
  await assert.rejects(command('restore', join(root, 'old'), commit), /合并/);
  write(join(root, 'added.json'), []);
  git('add', 'added.json');
  git('commit', '-q', '--amend', '--no-edit');
  await assert.rejects(command('restore', join(root, 'altered'), before), /文件树/);
});

test('GitHub Release 只上传已验原件和清单，公开后逐件下载，重试也能发现被替换的文件', async t => {
  const ctx = setup(t, [{ ...product, targets: [windows] }]);
  const file = addFile(ctx, windows);
  const { root, command, git, packages, commit } = ctx;
  const before = git('rev-parse', 'main');
  await command('tag');
  git('checkout', '-q', 'main');
  git('merge', '--no-ff', '-qm', 'release', commit);
  const directory = join(root, 'restored');
  await command('restore', directory, before);
  const remote = new Map();
  const downloads = new Set();
  let release;
  const { publish } = await import('../scripts/release/github.mjs');
  function gh(group, action, name, ...args) {
    assert.equal(group, 'release');
    assert.equal(name, tag);
    if (action === 'view') {
      if (!release) throw new Error('release not found');
      return JSON.stringify({ ...release, assets: [...remote.keys()].map(name => ({ name })) });
    }
    if (action === 'create') {
      assert.ok(args.includes('--verify-tag') && args.includes('--draft'));
      release = { isDraft: true, isPrerelease: false, body: args[args.indexOf('--notes') + 1] };
    } else if (action === 'upload') {
      assert.ok(release.isDraft);
      for (const path of args) remote.set(require('node:path').basename(path), readFileSync(path));
    } else if (action === 'edit') {
      assert.ok(args.includes('--draft=false'));
      release.isDraft = false;
    } else if (action === 'download') {
      const dir = args[args.indexOf('--dir') + 1];
      for (const [asset, data] of remote) {
        if (!release.isDraft) downloads.add(asset);
        writeFileSync(join(dir, asset), data);
      }
    } else assert.fail(action);
  }
  const deliver = () => publish(directory, '已确认的变更说明', { git, gh });
  release = { isDraft: true, isPrerelease: false, body: '其他说明' };
  assert.throws(deliver, /说明/);
  release = undefined;
  deliver();
  assert.equal(release.isDraft, false);
  assert.deepEqual(downloads, new Set(['acceptance.json', 'manifest.json', file, ...packages.map(pkg => pkg.file)]));
  const evidence = JSON.parse(remote.get('acceptance.json'));
  assert.deepEqual(evidence.manifest, read(join(root, windows.artifact, 'manifest.json')));
  assert.equal(remote.get(file).toString(), file);
  remote.set(file, Buffer.from('替换'));
  assert.throws(deliver, /SHA-256.*journal/);
  writeFileSync(join(directory, file), '替换');
  assert.throws(deliver, /SHA-256.*journal/);
});
