const { app } = require('electron');
const { readFile } = require('node:fs/promises');
const { runDesktop } = require('../../src/packages/desktop');
const { migrationProduct } = require('./credential-transfer.cjs');

async function inPage(mode) {
  async function call(path, input) {
    const response = await fetch('/api/modules/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    });
    if (!response.ok) throw new Error(path + ' ' + await response.text());
    return (await response.json()).data;
  }
  const passphrase = '迁移到新设备';
  if (mode === 'export') {
    for (const ref of ['bot', 'spare', 'remote']) {
      await call('credentials/set', { ref, value: 'desktop-' + ref });
    }
    await call('credentials/remove', { ref: 'remote' });
    const count = await call('transfer/exportCredentials', { credentials: ['bot'], passphrase });
    return { count };
  }
  const count = await call('transfer/import', { passphrase });
  const sent = await call('push/send', { channel: 'example', target: '群 A', message: '从 Server 恢复' });
  return { count, status: sent.result.status };
}

async function main() {
  const [mode, data, directory, key, file, address] = process.argv.slice(-6);
  const product = migrationProduct(file, { directory, key: () => readFile(key) }, address,
    ref => ref === 'remote' ? 'external-desktop' : undefined, { exportCredentials: 'local', import: 'local' });
  const window = await runDesktop(product, data);
  const result = await window.webContents.executeJavaScript(`(${inPage})(${JSON.stringify(mode)})`);
  console.log(JSON.stringify(result));
  app.quit();
}

main().catch(error => { console.error(error); app.exit(1); });
