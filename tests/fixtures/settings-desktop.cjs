const { app } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const { settingsProduct } = require('./settings-product.cjs');

async function changeSort() {
  async function call(operation, input) {
    const response = await fetch('/api/modules/settings/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    });
    if (!response.ok) throw new Error(await response.text());
    return (await response.json()).data;
  }
  const before = await call('get', { key: 'sort' });
  const saved = await call('set', { key: 'sort', value: 'created' });
  return { before, saved };
}

async function main() {
  const window = await runDesktop(settingsProduct(), process.argv.at(-1));
  const result = await window.webContents.executeJavaScript(`(${changeSort})()`);
  console.log(JSON.stringify(result));
  app.quit();
}

main().catch(error => { console.error(error); app.exit(1); });
