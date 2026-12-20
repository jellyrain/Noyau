const fs = require('node:fs');
const { join } = require('node:path');
const { createPhotoProduct } = require('../../src/examples/photos/index.cjs');
const { createTransferModule } = require('../../src/packages/transfer');
const { openTaskHost } = require('./task-host.cjs');

async function main(directory, file, phase, version) {
  const product = createPhotoProduct();
  const tags = ['公开'];
  product.managementAccess = { transfer: { preview: 'local', import: 'local' } };
  product.modules.push(createTransferModule({
    file, product: 'photos', confirmImport: true, dataVersion: Number(version), defaultTags: tags,
    fields: { 'notes:note': { title: tags, photo: tags, source: tags } },
    conversion: {
      steps: { 1: {
        required: { 'notes:note': ['title', 'photo'] },
        convert(rows) {
          for (const row of rows) row.fields.title += '的照片';
          return rows;
        },
      } },
      previewFields: { 'notes:note': ['title'] },
    },
  }));
  function interrupt() {
    fs.writeSync(1, JSON.stringify({ phase }) + '\n');
    process.kill(process.pid, 'SIGKILL');
  }
  if (phase === '整理记录') product.modules.find(module => module.id === 'notes').afterRestore = interrupt;
  const host = await openTaskHost(product, directory);
  if (phase === '移除旧资料') {
    const old = join(fs.realpathSync.native(directory), 'old.txt');
    const remove = fs.rmSync;
    fs.rmSync = (path, options) => {
      if (path === old) interrupt();
      return remove(path, options);
    };
  }
  try {
    const { token, incoming, removed } = await host.call('transfer', 'preview');
    if (incoming.records !== 2 || incoming.attachments !== 1 || removed.records !== 1 ||
      removed.attachments !== 1 || !removed.files.includes('old.txt')) throw new Error('预览范围不符');
    await host.call('transfer', 'import', { token });
    throw new Error('整份替换未中断');
  } finally { await host.close(); }
}

main(...process.argv.slice(2)).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
