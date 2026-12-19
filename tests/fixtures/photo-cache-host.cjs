const { app, dialog } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const { createPhotoProduct } = require('../../src/examples/photos/index.cjs');
const { createPhotoTransferProduct } = require('../../src/examples/photos/transfer.cjs');
const { withPhotoCache } = require('../../src/examples/photos/cache.cjs');

async function main(directory, file) {
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
  const product = file ? createPhotoTransferProduct(file) : createPhotoProduct();
  const window = await runDesktop(withPhotoCache(product), directory);
  if (file) {
    await window.webContents.executeJavaScript("call('transfer/import')");
    await window.loadURL(window.webContents.getURL());
  }
  const result = await window.webContents.executeJavaScript(`
    (async () => {
      async function waitFor(predicate) {
        const deadline = Date.now() + 5000;
        while (!predicate()) {
          if (Date.now() > deadline) throw new Error('等待相册显示超时');
          await new Promise(resolve => setTimeout(resolve, 20));
        }
      }
      await waitFor(() => document.querySelector('article img') && document.querySelector('fieldset:not([hidden])'));
      const buttons = Array.from(document.querySelectorAll('button'));
      buttons.find(item => item.textContent === '显示缩略图').click();
      await waitFor(() => document.body.innerText.includes('缩略图 1 份'));
      const pictures = Array.from(document.querySelectorAll('article img'));
      await Promise.all(pictures.map(image => image.decode()));
      const { capacity, categories } = await call('cache/stats');
      const [note] = await call('notes/list');
      const original = await call('attachments/read', { ref: note.photo });
      return { capacity, files: categories.map(item => item.files), widths: pictures.map(img => img.naturalWidth), original };
    })()
  `);
  console.log(JSON.stringify(result));
  app.quit();
}

main(...process.argv.slice(-2)).catch(error => {
  console.error(error);
  app.exit(1);
});
