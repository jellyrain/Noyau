const { app } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const { managementProduct, readWriteProduct } = require('./management-product.cjs');

async function checkInPage() {
  const initial = await fetch('/api/modules/updates/list', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'null',
  });
  const result = document.querySelector('output');
  const text = await new Promise(resolve => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      resolve(result.textContent);
    });
    observer.observe(result, { childList: true });
    document.querySelector('button').click();
  });
  const response = await fetch('/api/modules/updates/check', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"background":true}',
  });
  return { initial: (await initial.json()).data, text, direct: response.status };
}

async function main() {
  const [directory, scope] = process.argv.slice(-2);
  const product = scope === 'plain' ? readWriteProduct() : managementProduct(scope === 'unset' ? undefined : scope);
  const window = await runDesktop(product, directory);
  const result = await window.webContents.executeJavaScript(`(${checkInPage})()`);
  console.log(JSON.stringify(result));
  app.quit();
}

main().catch(error => { console.error(error); app.exit(1); });
