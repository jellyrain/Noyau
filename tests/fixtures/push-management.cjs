const { app } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const { createPushModule } = require('../../src/packages/push');

async function checkInPage() {
  async function click(id) {
    const result = document.querySelector('#result');
    return new Promise(resolve => {
      const observer = new MutationObserver(() => {
        observer.disconnect();
        resolve(result.textContent);
      });
      observer.observe(result, { childList: true });
      document.getElementById(id).click();
    });
  }
  return {
    config: JSON.parse(await click('save')),
    enabled: JSON.parse(await click('enable')),
    probe: JSON.parse(await click('probe')),
    sent: await click('send'),
    history: JSON.parse(await click('history')),
  };
}

async function main() {
  const [directory, page] = process.argv.slice(-2);
  const received = [];
  const inbox = {
    id: 'inbox',
    availability: () => ({ available: true }),
    testConnection: () => ({ available: true }),
    send(input) { received.push(input); return { status: 'accepted', receipt: '42' }; },
  };
  const window = await runDesktop({
    page, modules: [createPushModule([inbox], { managed: true })],
    managementAccess: { push: { configure: 'local', channels: 'local', setEnabled: 'local', testConnection: 'local' } },
  }, directory);
  const result = await window.webContents.executeJavaScript(`(${checkInPage})()`);
  console.log(JSON.stringify({ ...result, received }));
  app.quit();
}

main().catch(error => { console.error(error); app.exit(1); });
