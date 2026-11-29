import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [{ version }] = JSON.parse(readFileSync(process.argv[2]));
const { pull_request: pr } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH));
const sha = pr.merge_commit_sha;
const tag = 'v' + version;
assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), sha);
const ref = 'refs/tags/' + tag;
const tags = execFileSync('git', ['ls-remote', 'origin', ref, ref + '^{}'], { encoding: 'utf8' }).trim();
if (tags) {
  const ids = new Map(tags.split('\n').map(line => line.trim().split(/\s+/).reverse()));
  assert.equal(ids.get(ref + '^{}') ?? ids.get(ref), sha, tag + ' 已指向其他提交');
  const existing = spawnSync('gh', ['release', 'view', tag, '--json', 'isDraft,isPrerelease'], { encoding: 'utf8' });
  if (existing.status === 0) {
    const release = JSON.parse(existing.stdout);
    assert.ok(!release.isDraft && !release.isPrerelease, '已有同名草稿或预发行版，请核对');
    console.log(tag + ' 已经公开');
    process.exit(0);
  }
}
const description = pr.body?.match(/<!-- release-notes -->([\s\S]*?)<!-- \/release-notes -->/)?.[1].trim() || pr.title;
const notes = join(process.env.RUNNER_TEMP, 'release-notes.md');
writeFileSync(notes, description + '\n\n' + pr.html_url + '\n');
execFileSync('gh', ['release', 'create', tag, '--target', sha, '--title', tag, '--notes-file', notes], { stdio: 'inherit' });
