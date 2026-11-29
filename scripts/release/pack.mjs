import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const destination = resolve(process.argv[2]);
mkdirSync(destination, { recursive: true });
const workspace = JSON.parse(execFileSync('pnpm', ['-r', 'list', '--depth', '-1', '--json'], { encoding: 'utf8' }));
const packages = [];
for (const { path } of workspace) {
  const { name, version, private: isPrivate } = JSON.parse(readFileSync(join(path, 'package.json')));
  if (isPrivate || !name.startsWith('@rain-noyau/')) continue;
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const file = name.substring(1).replace('/', '-') + '-' + version + '.tgz';
  const tarball = join(destination, file);
  execFileSync('pnpm', ['pack', '--out', tarball], { cwd: path, stdio: 'inherit' });
  const manifest = JSON.parse(execFileSync('tar', ['-xOf', tarball, 'package/package.json'], { encoding: 'utf8' }));
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, version);
  const entries = new Set(execFileSync('tar', ['-tf', tarball], { encoding: 'utf8' }).trim().split('\n'));
  for (const entry of [manifest.main, manifest.types].filter(Boolean)) {
    assert.ok(entries.has('package/' + entry.replace(/^\.\//, '')), name + ' 缺少 ' + entry);
  }
  for (const [dep, spec] of Object.entries({ ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies })) {
    if (dep.startsWith('@rain-noyau/')) assert.equal(spec, version, name + ' → ' + dep);
    assert.ok(!/^(workspace|file|link):/.test(spec), name + ' → ' + dep);
  }
  const integrity = 'sha512-' + createHash('sha512').update(readFileSync(tarball)).digest('base64');
  packages.push({ name, version, file, integrity });
}
assert.equal(new Set(packages.map(pkg => pkg.version)).size, 1, '所有可发布框架包必须使用同一版本');
packages.sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(join(destination, 'manifest.json'), JSON.stringify(packages, null, 2) + '\n');
