const { join } = require('node:path');
const { createPlansProduct } = require('./product.cjs');

const directory = join(__dirname, '../../../dist/plans');
const backupFile = join(__dirname, '../../../dist/plans-backup.jsonl');
const product = createPlansProduct(undefined, { backupFile });
if (process.versions.electron) {
  require('../../packages/desktop').runDesktop(product, directory);
} else {
  require('../../packages/server').serve(product, directory).then(server => {
    console.log(server.url);
    process.once('SIGINT', () => server.close());
  });
}
