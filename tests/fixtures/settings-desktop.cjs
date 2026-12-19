const { app } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const { settingsProduct, localSettingsProduct } = require('./settings-product.cjs');

async function changeSettings(local) {
  async function call(operation, input) {
    const response = await fetch('/api/modules/settings/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    });
    if (!response.ok) return response.status;
    return (await response.json()).data;
  }
  if (!local) {
    const before = await call('get', { key: 'sort' });
    const saved = await call('set', { key: 'sort', value: 'created' });
    return { before, saved };
  }
  return {
    proxy: await call('get', { key: 'proxy' }),
    before: await call('get', { key: 'width' }),
    saved: await call('set', { key: 'width', value: 800 }),
    readPort: await call('get', { key: 'port', host: 'server' }),
    writePort: await call('set', { key: 'port', value: 8081, scope: 'desktop' }),
  };
}

async function main() {
  const { data, local } = JSON.parse(process.argv.at(-1));
  const product = local ? localSettingsProduct(local) : settingsProduct();
  if (local) {
    const width = product.modules[0].readLocal('width', { host: 'desktop', directory: data, page: product.page });
    product.window = { width };
  }
  const window = await runDesktop(product, data);
  const result = await window.webContents.executeJavaScript(`(${changeSettings})(${!!local})`);
  if (local) result.width = window.getSize()[0];
  console.log(JSON.stringify(result));
  app.quit();
}

main().catch(error => { console.error(error); app.exit(1); });
