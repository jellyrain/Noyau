const { openProduct } = require('../../src/packages/core');
const { settingsProduct } = require('./settings-product.cjs');

async function main() {
  const [directory, data, key] = process.argv.slice(2);
  const session = openProduct(settingsProduct({
    [key]: { scope: 'local', type: 'number', default: 0 },
  }, { product: 'reader', directory }), data);
  try {
    for (let value = 1; value <= 20; value++) {
      const response = await session.handle(new Request('noyau://product/api/modules/settings/set', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, value }),
      }), 'local');
      if (!response.ok) throw new Error(await response.text());
    }
    console.log(JSON.stringify({ key }));
  } finally { await session.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
