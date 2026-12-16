const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { app } = require('electron');
const { createNotesProduct } = require('../../src/examples/notes');
const fromDesktop = require('node:module').createRequire(require.resolve('../../src/examples/desktop/package.json'));
const { runDesktop } = fromDesktop('@rain-noyau/desktop');

const product = createNotesProduct();
const [notes] = product.modules;
const operations = { ...notes.operations, async create(input, use) {
  const note = notes.operations.create(input, use);
  for (let attempt = 0; attempt < 2; attempt++) {
    const quitting = once(app, 'will-quit');
    setImmediate(() => app.quit());
    await quitting;
  }
  await delay(700);
  return note;
} };

runDesktop({ page: product.page, modules: [{ ...notes, operations }] }, app.commandLine.getSwitchValue('data-dir'))
  .then(window => window.webContents.executeJavaScript(`void fetch('/api/modules/notes/create', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '退出中的笔记', body: '完整正文' })
  })`)).catch(error => { console.error(error); app.exit(1); });
