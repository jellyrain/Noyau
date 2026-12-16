const fs = require('node:fs');
const { join } = require('node:path');
const { serve } = require('../../src/packages/server');
const { migrationProduct } = require('./credential-transfer.cjs');

async function main() {
  const [phase, file, data, directory, key] = process.argv.slice(-5);
  function interrupt() {
    fs.writeSync(1, JSON.stringify({ phase }) + '\n');
    process.kill(process.pid, 'SIGKILL');
  }
  const product = migrationProduct(file, {
    directory,
    key() {
      if (phase === '读取目标密钥') interrupt();
      return fs.readFileSync(key);
    },
  }, '', undefined, { import: 'local' });
  const server = await serve(product, data, 0);
  const original = join(fs.realpathSync.native(data), 'old.txt');
  const remove = fs.rmSync;
  fs.rmSync = (path, options) => {
    if (path === original && phase === '移除旧资料') interrupt();
    return remove(path, options);
  };
  try {
    const result = await fetch(server.url + '/api/modules/transfer/import', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ replace: true, passphrase: '迁移到新设备' }),
    });
    throw new Error('未在预期时刻退出，导入返回 ' + result.status);
  } finally { await server.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
