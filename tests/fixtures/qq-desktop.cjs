const { app } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const { createQQProduct } = require('../../src/examples/qq-bot/product.cjs');

async function checkPage() {
  const select = id => document.getElementById(id);
  const form = document.querySelector('fieldset');
  async function ready() {
    while (form.disabled) await new Promise(resolve => setTimeout(resolve, 10));
    return select('result').textContent;
  }
  async function click(id) {
    select(id).click();
    return ready();
  }
  function switchTo(channel) {
    select('channel').value = channel;
    select('channel').dispatchEvent(new Event('change'));
    return ready();
  }
  await ready();
  select('appId').value = '10001';
  select('ref').value = 'notice';
  select('target').value = 'Alice';
  await click('save');
  await click('enable');
  const probe = await click('probe');
  select('message').value = '桌面私聊';
  const sent = await click('send');
  const history = await click('history');
  await switchTo('qq-onebot');
  select('target').value = '123456';
  await click('save');
  await click('enable');
  await switchTo('qq-bot');
  await click('disable');
  return { probe, sent, history, page: document.body.textContent };
}

async function main() {
  const [directory, url] = process.argv.slice(-2);
  const window = await runDesktop(createQQProduct(url), directory);
  const result = await window.webContents.executeJavaScript(`(${checkPage})()`);
  console.log(JSON.stringify(result));
  app.quit();
}

main().catch(error => { console.error(error); app.exit(1); });
