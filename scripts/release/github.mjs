import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256 } from '../../src/packages/core/artifact.ts';
import { git, verifiedFiles } from './verified.mjs';

function verifyDownload(gh, tag, assets) {
  const temp = mkdtempSync(join(tmpdir(), 'noyau-download-'));
  try {
    gh('release', 'download', tag, '--dir', temp);
    assert.deepEqual(readdirSync(temp).sort(), [...assets.keys()].sort(), 'Release 附件清单');
    for (const [file, digest] of assets) {
      const actual = sha256(join(temp, file));
      assert.equal(actual, digest, '下载 SHA-256 不符 ' + file);
      console.log(actual, file);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function publish(directory, notes, { git, gh }) {
  const { tag, commit, assets } = verifiedFiles(directory, git);
  const body = notes + '\n\n候选提交 ' + commit + '。请在 acceptance.json 中按文件名和 SHA-256 查询验收记录。';
  const view = () => JSON.parse(gh('release', 'view', tag, '--json', 'isDraft,isPrerelease,body,assets'));
  let release;
  try {
    release = view();
  } catch (error) {
    if (!/release not found/i.test(error.message)) throw error;
    gh('release', 'create', tag, '--verify-tag', '--draft', '--title', tag, '--notes', body);
    release = view();
  }
  assert.ok(!release.isPrerelease, '已有同名预发行版');
  assert.equal(release.body.replaceAll('\r\n', '\n').trim(), body, '已有 Release 与确认的变更说明不符');
  if (release.isDraft) {
    const existing = new Set(release.assets.map(asset => asset.name));
    const missing = [...assets.keys()].filter(file => !existing.has(file));
    if (missing.length) gh('release', 'upload', tag, ...missing.map(file => join(directory, file)));
    verifyDownload(gh, tag, assets);
    gh('release', 'edit', tag, '--draft=false', '--verify-tag');
    assert.equal(view().isDraft, false, 'Release 仍为草稿');
  }
  verifyDownload(gh, tag, assets);
}

if (import.meta.main) {
  const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  let { pull_request: pr } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH));
  if (!pr) {
    const sha = git('rev-parse', 'HEAD');
    const prs = JSON.parse(gh('api', 'repos/{owner}/{repo}/commits/' + sha + '/pulls'));
    pr = prs.find(item => item.merge_commit_sha === sha && item.base.ref === 'main');
  }
  assert.ok(pr && pr.head.sha === git('rev-parse', 'HEAD^2'), '缺少对应的发布 PR');
  const description = pr.body?.match(/<!-- release-notes -->([\s\S]*?)<!-- \/release-notes -->/)?.[1].trim();
  assert.ok(description, '发布 PR 缺少已确认的变更说明');
  if (process.argv[2] !== '--check-notes') {
    publish(process.argv[2], description.replaceAll('\r\n', '\n') + '\n\n' + pr.html_url, { git, gh });
  }
}
