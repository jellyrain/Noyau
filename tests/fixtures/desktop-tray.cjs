const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { once } = require('node:events');
const { app, Menu, nativeImage, powerMonitor } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const { trayProduct } = require('./tray-product.cjs');

async function main() {
  const [directory, page, mode] = process.argv.slice(-3);
  app.setPath('userData', join(page, '..', 'runtime'));
  if (mode === 'close') {
    const window = await runDesktop(trayProduct(page), directory);
    window.once('closed', () => console.log(JSON.stringify({ closed: true })));
    window.close();
    return;
  }
  let menu;
  const ready = Promise.withResolvers();
  const writing = Promise.withResolvers();
  const release = Promise.withResolvers();
  const product = {
    ...trayProduct(page, submit => {
      powerMonitor.once('resume', () => { void submit(); });
      ready.resolve(submit);
    }, note => {
      writing.resolve(note.task);
      return release.promise;
    }),
    tray: {
      icon: nativeImage.createFromBitmap(Buffer.alloc(16 * 16 * 4, 255), { width: 16, height: 16 }),
      menu({ show, quit }) {
        menu = Menu.buildFromTemplate([
          { id: 'show', label: '打开笔记', click: show },
          { id: 'quit', label: '退出笔记', click: quit },
        ]);
        return menu;
      },
    },
  };
  const window = await runDesktop(product, directory);
  if (mode === 'again') assert.fail('不应打开第二个主窗口');
  assert.ok(menu, '应提供产品指定的托盘菜单');
  await window.webContents.executeJavaScript("document.querySelector('input').value = '未保存的笔记'");
  const hidden = once(window, 'hide');
  window.close();
  await hidden;
  assert.equal(window.isVisible(), false);
  if (mode === 'drain') {
    const submit = await ready.promise;
    powerMonitor.emit('suspend');
    powerMonitor.emit('resume');
    const id = await writing.promise;
    const quit = once(process, 'message');
    process.send({ id });
    await quit;
    const quitting = once(app, 'will-quit');
    app.once('before-quit', () => { void submit().catch(() => {}); });
    menu.getMenuItemById('quit').click();
    await quitting;
    const finish = once(process, 'message');
    process.send({ draining: true });
    await finish;
    release.resolve();
    return;
  }
  const visible = once(window, 'show');
  if (mode === 'restart') {
    function launch(name, mode) {
      const args = [__filename, join(directory, '..', name), page, mode];
      if (process.platform === 'linux') args.unshift('--no-sandbox');
      return promisify(execFile)(process.execPath, args, { timeout: 7000 });
    }
    const other = await launch('copy', 'menu');
    assert.match(other.stdout, /未保存的笔记/);
    assert.equal(window.isVisible(), false);
    await launch('alias', 'again');
  } else menu.getMenuItemById('show').click();
  await visible;
  assert.equal(window.isVisible(), true);
  const draft = await window.webContents.executeJavaScript("document.querySelector('input').value");
  console.log(JSON.stringify({ draft }));
  window.close();
  menu.getMenuItemById('quit').click();
}

main().catch(error => { console.error(error); app.exit(1); });
