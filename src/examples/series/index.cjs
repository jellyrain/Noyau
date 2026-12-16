const { join } = require('node:path');
const product = require('./product.cjs');

const directory = join(__dirname, '../../../dist/series');
if (process.versions.electron) {
  require('../../packages/desktop').runDesktop(product, directory);
} else {
  require('../../packages/server').serve(product, directory).then(server => {
    console.log(server.url);
    process.once('SIGINT', () => server.close());
  });
}
