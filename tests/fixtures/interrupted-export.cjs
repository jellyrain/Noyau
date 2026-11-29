const { openProduct, createNotesProduct } = require('./transfer-product.cjs');
const fs = require('node:fs/promises');

const directory = process.argv[2];
const session = openProduct(createNotesProduct('vue', directory), directory);
fs.rename = async () => {
  process.send('准备替换导出包');
  await new Promise(() => {});
};
session.handle(new Request('http://product/api/modules/transfer/export', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(['笔记']),
})).catch(error => { console.error(error); process.exit(1); });
process.on('message', () => {});
