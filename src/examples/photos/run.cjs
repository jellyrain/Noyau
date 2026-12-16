const { join } = require('node:path');
const { createPhotoProduct } = require('./index.cjs');

const directory = join(__dirname, '../../../dist/photos');
const product = createPhotoProduct();
if (process.versions.electron) {
  require('../../packages/desktop').runDesktop(product, directory);
} else {
  require('../../packages/server').serve(product, directory).then(server => {
    console.log(server.url);
    process.once('SIGINT', () => server.close());
  });
}
