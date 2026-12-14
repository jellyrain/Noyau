import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { git, verifiedFiles } from './verified.mjs';

const [mode, directory] = process.argv.slice(2);
assert.ok(['submit', 'verify'].includes(mode));
const { packages } = verifiedFiles(directory, git);
assert.ok(packages.length > 0);
const hash = data => 'sha512-' + createHash('sha512').update(data).digest('base64');
for (const pkg of packages) {
  assert.equal(hash(readFileSync(join(directory, pkg.file))), pkg.integrity, '交付文件损坏：' + pkg.file);
}

async function metadata(name) {
  const url = 'https://registry.npmjs.org/' + encodeURIComponent(name);
  const response = await fetch(url, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(30000) });
  if (response.status === 404) return {};
  if (!response.ok) throw new Error(name + ' 查询失败：HTTP ' + response.status);
  return (await response.json()).versions ?? {};
}

function checkPublished(pkg, versions) {
  const version = versions[pkg.version];
  if (!version) return false;
  assert.equal(version.dist.integrity, pkg.integrity, pkg.name + '@' + pkg.version + ' 在 npm 上的内容不同');
  return true;
}

function stage(pkg, tarball) {
  const cwd = mkdtempSync(join(tmpdir(), 'noyau-stage-'));
  assert.ok(process.env.NPM_STAGE_TOKEN, '新包需要 NPM_STAGE_TOKEN');
  const userconfig = join(cwd, 'npmrc');
  writeFileSync(userconfig, '//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}\n', { mode: 0o600 });
  const env = { ...process.env, NODE_AUTH_TOKEN: process.env.NPM_STAGE_TOKEN, NPM_CONFIG_USERCONFIG: userconfig };
  const staged = JSON.parse(execFileSync('npm', ['stage', 'list', pkg.name, '--json'], { cwd, env, encoding: 'utf8' }));
  const existing = staged.find(item => item.packageName === pkg.name && item.version === pkg.version);
  if (existing) {
    assert.match(existing.id, /^[0-9a-f-]{36}$/i);
    const file = execFileSync('npm', ['stage', 'download', existing.id], { cwd, env, encoding: 'utf8' }).trim();
    assert.equal(hash(readFileSync(join(cwd, file))), pkg.integrity, pkg.name + '@' + pkg.version + ' 的待审内容不同');
    return;
  }
  execFileSync('npm', ['stage', 'publish', tarball, '--access', 'public', '--ignore-scripts'], { cwd, env, stdio: 'inherit' });
}

if (mode === 'submit') {
  for (const pkg of packages) {
    const versions = await metadata(pkg.name);
    if (checkPublished(pkg, versions)) continue;
    const tarball = resolve(directory, pkg.file);
    if (Object.keys(versions).some(v => v !== '0.0.0-stage')) {
      execFileSync('npm', ['publish', tarball, '--access', 'public', '--ignore-scripts'], { stdio: 'inherit' });
    } else {
      stage(pkg, tarball);
      console.log(pkg.name + '@' + pkg.version + ' 已提交 npm 待审，请维护者在 Staged Packages 确认。');
    }
  }
} else {
  const remaining = new Set(packages);
  const deadline = Date.now() + 45 * 60_000;
  while (remaining.size) {
    for (const pkg of remaining) {
      const versions = await metadata(pkg.name);
      if (!checkPublished(pkg, versions)) continue;
      const response = await fetch(versions[pkg.version].dist.tarball, { signal: AbortSignal.timeout(60000) });
      assert.ok(response.ok, pkg.name + ' 下载失败：HTTP ' + response.status);
      assert.equal(hash(Buffer.from(await response.arrayBuffer())), pkg.integrity, pkg.name + ' 下载校验失败');
      remaining.delete(pkg);
    }
    if (remaining.size) {
      const names = Array.from(remaining, pkg => pkg.name + '@' + pkg.version).join(', ');
      assert.ok(Date.now() < deadline, '等待公开超时。批准后重跑失败的作业：' + names);
      console.log('等待 npm 审批或扫描：' + names);
      await delay(30000);
    }
  }
}
