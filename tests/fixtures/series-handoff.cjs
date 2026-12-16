const { app } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const product = require('../../src/examples/series/product.cjs');
const { request } = require('./task-host.cjs');

async function inPage(read) {
  const ready = async () => {
    while (document.querySelector('button').disabled) await new Promise(resolve => setTimeout(resolve, 10));
  };
  await ready();
  const before = await read(['series']);
  const labels = Array.from(document.querySelectorAll('tbody td:first-of-type'), cell => cell.textContent);
  document.querySelector('#publish').click();
  await ready();
  return { before, labels, after: await read(['series']) };
}

runDesktop(product, process.argv.at(-1)).then(async window => {
  const result = await window.webContents.executeJavaScript(`(${inPage})(${request})`);
  console.log(JSON.stringify(result));
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
