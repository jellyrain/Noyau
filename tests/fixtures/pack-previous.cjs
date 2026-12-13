const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { copyFileSync, mkdirSync, readFileSync } = require('node:fs');
const { load, pkg, packFixture } = require('./desktop-update.cjs');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');

const version = '44.10.2';
const checksums = {
  'linux-arm64': '17c7e2740c397957255d2eda16f8f9042230f84ffb458400a9cc14f9e0dd6879',
  'linux-x64': 'd2f9319dc81d6786c684a80f63d728421761f55a27a3ae3bd373250f0f40fdca',
  'win32-arm64': '1fb2e41638a82e88c6368a863aabb74c64e25214ec97aaba51db2a91eff3880c',
  'win32-x64': '7af18e85a1537b832924ae3b0e5146602f2f4f4b0c77c74e4ae0dc251ca338f9',
};

function previous(output, archive) {
  const target = process.platform + '-' + process.arch;
  assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'), checksums[target]);
  const manifest = { ...pkg, dependencies: { ...pkg.dependencies, electron: version } };
  return packFixture(output, manifest, options => {
    const dist = join(options.project, 'electron');
    mkdirSync(dist);
    if (process.platform === 'win32') execFileSync('tar', ['-xf', archive, '-C', dist]);
    else execFileSync('unzip', ['-q', archive, '-d', dist]);
    const { bundleDesktop } = require(join(load.resolve('@rain-noyau/desktop/pack'), '../bundle.js'));
    copyFileSync(join(__dirname, 'notes-v1.cjs'), join(options.project, 'notes-v1.cjs'));
    return bundleDesktop({ ...options, entry: 'notes-v1.cjs', files: ['product.cjs'] }, { dist, version });
  });
}

if (require.main === module) previous(process.argv[2], resolve(process.argv[3]));
module.exports = { previous, version };
