const { join } = require('node:path');
const { createPhotoProduct } = require('./index.cjs');
const { withPhotoCache } = require('./cache.cjs');
const { createPhotoTransferProduct } = require('./transfer.cjs');

const root = join(__dirname, '../../../dist');
const restored = process.argv.includes('--restored');
const directory = join(root, restored ? 'photos-restored' : 'photos');
const product = withPhotoCache(restored || process.argv.includes('--transfer')
  ? createPhotoTransferProduct(join(root, 'photos.export'))
  : createPhotoProduct());
if (process.versions.electron) {
  require('../../packages/desktop').runDesktop(product, directory);
} else {
  require('../../packages/server').serve(product, directory).then(server => {
    console.log(server.url);
    process.once('SIGINT', () => server.close());
  });
}
