const { createNotesProduct } = require('../../src/examples/notes');

const directory = process.argv.find(arg => arg.startsWith('--data-dir=')).slice('--data-dir='.length);
const product = createNotesProduct();
const [notes] = product.modules;
const operations = { ...notes.operations, interrupt(_, use) {
  notes.operations.update({ where: {}, changes: { title: '未提交'.repeat(1024 * 1024) } }, use);
  return new Promise(() => {
    process.stdout.write('已修改标题，尚未提交\n', () => process.kill(process.pid, 'SIGKILL'));
  });
} };
const entry = { ...product, modules: [{ ...notes, operations }] };
const endpoint = '/api/modules/notes/interrupt';
const request = { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' };

async function start() {
  if (process.versions.electron) {
    const { runDesktop } = require('../../src/packages/desktop');
    const window = await runDesktop(entry, directory);
    await window.webContents.executeJavaScript(`fetch(${JSON.stringify(endpoint)}, ${JSON.stringify(request)})`);
  } else {
    const { serve } = require('../../src/packages/server');
    const server = await serve(entry, directory, 0);
    await fetch(server.url + endpoint, request);
  }
}

start().catch(error => { console.error(error); process.exit(1); });
