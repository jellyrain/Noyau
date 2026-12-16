const { app } = require('electron');
const { readFile } = require('node:fs/promises');
const { runDesktop } = require('../../src/packages/desktop');
const { credentialProduct } = require('./credentials-product.cjs');

async function changeInPage() {
  const post = (path, input = null) => fetch('/api/modules/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  const message = { channel: 'example', target: '群 A', message: '更新提醒' };
  const before = (await (await post('credentials/list')).json()).data;
  await post('push/send', message);
  const updated = (await (await post('credentials/set', { ref: 'bot', value: 'second-token' })).json()).data;
  const denied = (await post('credentials/remove', { ref: 'bot' })).status;
  await post('push/send', message);
  return { before, updated, denied };
}

async function main() {
  const [data, directory, file, address] = process.argv.slice(-4);
  const product = credentialProduct({ local: { directory, key: () => readFile(file) } }, address);
  delete product.managementAccess.credentials.remove;
  const window = await runDesktop(product, data);
  const result = await window.webContents.executeJavaScript(`(${changeInPage})()`);
  console.log(JSON.stringify(result));
  app.quit();
}

main().catch(error => { console.error(error); app.exit(1); });
