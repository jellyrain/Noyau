const { createTransferModule } = require('../../packages/transfer');
const { createPhotoProduct } = require('./index.cjs');

function createPhotoTransferProduct(file, confirmImport = false) {
  const product = createPhotoProduct();
  const tags = row => row.fields.title.startsWith('草稿') ? ['草稿'] : ['公开'];
  product.modules.push(createTransferModule({
    product: 'photos',
    file, confirmImport,
    defaultTags: ['公开'],
    fields: {
      'notes:note': { title: tags, photo: tags, source: tags },
    },
  }));
  product.managementAccess = {
    transfer: { import: 'local', ...(confirmImport && { preview: 'local', cancelImport: 'local' }) },
  };
  return product;
}

module.exports = { createPhotoTransferProduct };
