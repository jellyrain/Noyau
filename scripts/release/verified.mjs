import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 as fileHash } from '../../src/packages/core/artifact.ts';
import { sha256 } from './products.mjs';

export const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

export function verifiedFiles(directory, git) {
  const contents = readFileSync(join(directory, 'acceptance.json'));
  const { commit, version, packages, files } = JSON.parse(contents);
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const tag = 'v' + version;
  const ref = 'refs/tags/' + tag;
  const { digest } = JSON.parse(git('for-each-ref', '--format=%(contents)', ref));
  assert.equal(git('rev-parse', ref + '^{commit}'), commit, tag);
  assert.equal(git('rev-parse', 'HEAD^2'), commit, '合并的候选提交');
  assert.equal(sha256(contents), digest, '验收摘要');
  const manifest = readFileSync(join(directory, 'manifest.json'));
  assert.deepEqual(JSON.parse(manifest), packages, 'npm 清单');
  const assets = new Map([['acceptance.json', digest], ['manifest.json', sha256(manifest)]]);
  for (const item of [...packages, ...files]) {
    const hash = fileHash(join(directory, item.file));
    assert.equal(hash, item.sha256.toLowerCase(), 'SHA-256 ' + item.file);
    assets.set(item.file, hash);
  }
  return { tag, commit, packages, assets };
}
