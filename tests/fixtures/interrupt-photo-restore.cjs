const fs = require('node:fs');
const { join } = require('node:path');
const { createPhotoTransferProduct } = require('../../src/examples/photos/transfer.cjs');
const { openTaskHost } = require('./task-host.cjs');

async function main(directory, file, phase) {
  const product = createPhotoTransferProduct(file);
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
    await host.call('transfer', 'import', { replace: true });
    throw new Error('整份替换未中断');
  } finally { await host.close(); }
}

main(...process.argv.slice(2)).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
