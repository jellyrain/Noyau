const { app } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const { createQQProduct } = require('../../src/examples/qq-bot/product.cjs');

async function interact(button) {
  const form = document.querySelector('fieldset');
  async function ready() {
    while (form.disabled) await new Promise(resolve => setTimeout(resolve, 10));
  }
  await ready();
  document.getElementById(button).click();
  await ready();
  const read = id => document.getElementById(id).textContent;
  return { code: read('code'), state: read('state'), result: read('result') };
}

async function main() {
  const [directory, url] = process.argv.slice(-2);
  const product = createQQProduct(url);
  const window = await runDesktop(product, directory);
  const click = id => window.webContents.executeJavaScript(`(${interact})(${JSON.stringify(id)})`);
  const { code } = await click('bind');
  product.simulateChat('私聊 ' + code);
  const candidate = await click('check');
  const saved = await click('confirm');
  await click('enable');
  const sent = await click('send');
  console.log(JSON.stringify({ candidate, saved, sent }));
  app.quit();
}

main().catch(error => { console.error(error); app.exit(1); });
