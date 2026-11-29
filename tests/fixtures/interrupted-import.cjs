const fs = require('node:fs');
const { basename } = require('node:path');
const { createRequire } = require('node:module');
const { createNotesProduct } = require('./transfer-product.cjs');

const [directory, phase] = process.argv.slice(2);
const fromServer = createRequire(require.resolve('../../src/examples/server/package.json'));

async function start() {
  const server = await fromServer('@rain-noyau/server').serve(createNotesProduct('vue', directory), directory, 0);
  function interrupt() {
    fs.writeSync(1, phase + '\n');
    process.kill(process.pid, 'SIGKILL');
  }
  if (phase === '暂存中') {
    const mkdir = fs.mkdirSync;
    fs.mkdirSync = (path, options) => {
      const result = mkdir(path, options);
      if (basename(path).startsWith('.noyau-import-')) interrupt();
      return result;
    };
  } else {
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (basename(to) === 'noyau.sqlite' && phase === '安装前') interrupt();
      rename(from, to);
      if (basename(to) === 'noyau.sqlite' && phase === '安装后') interrupt();
    };
  }
  try {
    const response = await fetch(server.url + '/api/modules/transfer/import', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ replace: true }),
    });
    throw new Error('未在指定时点中断：' + await response.text());
  } finally { await server.close(); }
}
start().catch(error => { console.error(error); process.exitCode = 1; });
