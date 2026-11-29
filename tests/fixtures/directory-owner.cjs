const { DataDirectoryInUseError, openProduct } = require('../../src/packages/core');

const [directory, page] = process.argv.slice(2);
process.once('message', () => {
  try {
    const session = openProduct({ page, modules: [] }, directory);
    process.send('已打开', () => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
      session.close();
    });
  } catch (error) {
    process.send(error instanceof DataDirectoryInUseError ? '已占用' : error.message);
  }
});
process.send('就绪');
