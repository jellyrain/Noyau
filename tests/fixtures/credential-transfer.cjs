const { createTransferModule } = require('../../src/packages/transfer');
const { credentialProduct } = require('./credentials-product.cjs');

exports.migrationProduct = (file, local, address, external, access = {}, confirmImport = false) => {
  const product = credentialProduct({ local, external, exportable: ['bot', 'spare', 'remote'] }, address);
  product.modules.push(createTransferModule({
    file, confirmImport, product: 'notify', defaultTags: ['设置'], credentials: true,
    fields: { 'credentials:credential': { ref: ['设置'] } },
  }));
  product.managementAccess.transfer = access;
  return product;
};
