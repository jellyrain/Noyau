const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join, relative } = require('node:path');

exports.serverCommand = function (entry, args) {
  return process.platform === 'win32' ? [process.env.ComSpec, ['/d', '/c', entry, ...args]] : [entry, args];
};

exports.unpackServer = function (output, root, { product, version, noyauVersion }) {
  const windows = process.platform === 'win32';
  const platform = windows ? 'windows' : 'ubuntu';
  const format = windows ? 'zip' : 'tar.gz';
  const file = `${product}-${version}-server-${platform}-${process.arch}.${format}`;
  const archive = join(output, file);
  const manifest = JSON.parse(readFileSync(join(output, 'manifest.json')));
  assert.deepEqual(manifest, [{
    product, version, runtime: 'server', platform, arch: process.arch, format, file, noyauVersion,
    nodeVersion: process.versions.node, sha256: createHash('sha256').update(readFileSync(archive)).digest('hex'),
  }]);
  execFileSync('tar', ['-xf', relative(root, archive)], { cwd: root });
  const entry = windows ? product + '\\serve.cmd' : './' + product + '/serve';
  return { item: manifest[0], archive, entry };
};
