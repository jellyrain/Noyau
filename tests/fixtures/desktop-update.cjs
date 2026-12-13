const { createRequire } = require('node:module');
const { copyFileSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const example = resolve(__dirname, '../../src/examples/desktop');
const load = createRequire(join(example, 'package.json'));
const pkg = load('./package.json');

function packFixture(output, manifest, build) {
  const project = mkdtempSync(join(example, 'update-'));
  try {
    writeFileSync(join(project, 'package.json'), JSON.stringify(manifest));
    copyFileSync(join(example, 'product.cjs'), join(project, 'product.cjs'));
    return build({ project, output, product: 'notes', entry: 'product.cjs', upgrade: { directory: '.noyau/notes' } });
  } finally { rmSync(project, { recursive: true, force: true }); }
}

function packUpdate(output) {
  const { packDesktop } = load('@rain-noyau/desktop/pack');
  return packFixture(output, { ...pkg, version: '0.2.0' }, options => {
    copyFileSync(join(__dirname, 'notes-v2.cjs'), join(options.project, 'notes-v2.cjs'));
    return packDesktop({ ...options, entry: 'notes-v2.cjs', files: ['product.cjs'] });
  });
}

module.exports = { load, pkg, packFixture, packUpdate };
