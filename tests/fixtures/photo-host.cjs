const { createPhotoProduct } = require('../../src/examples/photos/index.cjs');
const { createPhotoTransferProduct } = require('../../src/examples/photos/transfer.cjs');
const { request } = require('./task-host.cjs');

async function exercise(call, read, content) {
  if (content) {
    for (const title of ['上午', '下午']) {
      const photo = await call(['attachments', 'save', { content }]);
      await call(['notes', 'save', { title, source: 'https://offline.invalid/photo.png', photo }]);
    }
  }
  const result = [];
  for (const { title, source, photo, url } of await call(['notes', 'list'])) {
    result.push({ title, source, photo, original: await read(url), content: await call(['attachments', 'read', { ref: photo }]) });
  }
  return result;
}

async function main(directory, content, file, passphrase) {
  const product = file ? createPhotoTransferProduct(file) : createPhotoProduct();
  let call, read, close, show;
  if (process.versions.electron) {
    const { app, dialog } = require('electron');
    app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
    const window = await require('../../src/packages/desktop').runDesktop(product, directory);
    call = args => window.webContents.executeJavaScript('(' + request + ')(' + JSON.stringify(args) + ')');
    read = url => window.webContents.executeJavaScript('fetch(' + JSON.stringify(url) +
      ').then(r => r.arrayBuffer()).then(bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))))');
    show = async () => {
      await window.loadURL(window.webContents.getURL());
      return window.webContents.executeJavaScript(`
        (async () => {
          const end = Date.now() + 3000;
          while (!document.querySelector('article img') && Date.now() < end) {
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          const pictures = Array.from(document.querySelectorAll('article img'));
          await Promise.all(pictures.map(img => img.decode()));
          return pictures.map(img => img.naturalWidth);
        })()
      `);
    };
    close = () => app.quit();
  } else {
    const server = await require('../../src/packages/server').serve(product, directory, 0);
    call = args => request(args, server.url);
    read = async url => Buffer.from(await (await fetch(server.url + url)).arrayBuffer()).toString('base64');
    close = server.close;
  }
  try {
    const options = passphrase ? { passphrase } : {};
    let count;
    if (file && !content) count = await call(['transfer', 'import', options]);
    const notes = await exercise(call, read, content);
    if (file && content) count = await call(['transfer', 'export', options]);
    console.log(JSON.stringify({ notes, count, widths: await show?.() }));
  } finally { await close(); }
}

main(...process.argv.slice(process.argv.indexOf(__filename) + 1)).catch(error => {
  console.error(error);
  if (process.versions.electron) require('electron').app.exit(1);
  process.exitCode = 1;
});
