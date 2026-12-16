const { app, dialog } = require('electron');
const { dirname } = require('node:path');
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { version } = require('./package.json');
const createProduct = version === '1.0.0' ? require('./product.cjs') : require('./notes-v2.cjs');

module.exports = (directory, desktop) => {
  const product = createProduct(directory, desktop);
  if (!desktop.update) return product;
  product.modules.find(module => module.id === 'desktop').operations.ready = () => true;
  const report = app.commandLine.getSwitchValue('result');
  const firstLaunch = !existsSync(report);
  const record = value => appendFileSync(report, JSON.stringify(value) + '\n');
  dialog.showMessageBoxSync = ({ buttons }) => {
    const choice = app.commandLine.getSwitchValue('pick');
    const picked = buttons.indexOf(choice);
    if (picked < 0) throw new Error('缺少选项：' + choice);
    record({ choice });
    return picked;
  };
  dialog.showMessageBox = async ({ message }) => { record({ message }); return { response: 0 }; };
  app.once('browser-window-created', (_, window) => {
    const web = window.webContents;
    web.once('did-finish-load', async () => {
      if (app.commandLine.getSwitchValue('reject-confirmation') && version === '2.0.0') return;
      try {
        const call = (path, input) => web.executeJavaScript(`
          fetch('/api/modules/' + ${JSON.stringify(path)}, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(input))},
          }).then(async response => response.ok ? (await response.json()).data : Promise.reject(await response.text()))
        `);
        const title = app.commandLine.getSwitchValue('save');
        if (title) {
          const [previous] = await call('notes/get', {});
          await call('notes/save', { target: previous ? { $ref: previous.$ref } : null, changes: { title, body: '移动前保存' } });
          await web.executeJavaScript("localStorage.setItem('title', '便携笔记')");
        }
        const note = await call('notes/get', {});
        record({
          directory, version, body: note[0]?.body, title: note[0]?.title,
          browser: await web.executeJavaScript("localStorage.getItem('title')"),
          paths: ['userData', 'sessionData', 'temp', 'downloads', 'logs'].map(name => app.getPath(name)),
        });
        const manifest = app.commandLine.getSwitchValue('update-manifest');
        if (manifest && version === '1.0.0' && firstLaunch) {
          const [item] = JSON.parse(readFileSync(manifest, 'utf8'));
          return desktop.update(dirname(manifest), item);
        }
        if (version === '2.0.0') {
          await web.executeJavaScript(`
            (async () => {
              const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' };
              while ((await fetch('/api/modules/desktop/ready', init)).status === 503) {
                await new Promise(resolve => setTimeout(resolve, 10));
              }
            })()
          `);
        }
        app.quit();
      } catch (error) {
        writeFileSync(report + '.error', String(error));
        app.exit(1);
      }
    });
  });
  return product;
};
