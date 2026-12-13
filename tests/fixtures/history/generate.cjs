const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdir, rename } = require('node:fs/promises');
const { dirname, join, resolve } = require('node:path');
const { createProduct } = require('./product.cjs');
const samples = require('./samples.json');

async function generate(checkout, destination) {
  const revision = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const sample = samples.find(item => item.revision === revision);
  if (!sample) throw new Error('样本清单中没有这个生成提交：' + revision);
  const packages = resolve(checkout, 'src/packages');
  const { openProduct } = require(join(packages, 'core'));
  const directory = resolve(destination, sample.directory);
  await mkdir(dirname(directory));
  const file = join(dirname(directory), 'export.tmp');
  const session = openProduct(createProduct(file, packages), directory);
  async function call(operation, input) {
    const response = await session.handle(new Request('http://product/api/modules/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }));
    if (!response.ok) throw new Error(await response.text());
    return (await response.json()).data;
  }
  try {
    const saved = await call('notes/save', sample.note);
    assert.deepEqual(await call('notes/get', null), [{ ...sample.note, $ref: saved.$ref }]);
    for (const entry of sample.exports) {
      assert.equal(await call('transfer/export', entry.passphrase ? { passphrase: entry.passphrase } : null), 1);
      await rename(file, resolve(destination, entry.path));
    }
  } finally { await session.close(); }
}

generate(...process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
