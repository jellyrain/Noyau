const { dialog } = require('electron');
const { createPhotoTransferProduct } = require('../../src/examples/photos/transfer.cjs');
const { openTaskHost } = require('./task-host.cjs');

async function main(directory, file) {
  let dialogs = 0;
  dialog.showOpenDialog = async () => ++dialogs === 1
    ? { canceled: true, filePaths: [] }
    : { canceled: false, filePaths: [file] };
  const product = createPhotoTransferProduct(file + '.other', true);
  const { call, close } = await openTaskHost(product, directory);
  try {
    const photo = await call('attachments', 'save', { content: 'b2xk' });
    await call('notes', 'save', { title: '原笔记', photo });
    const preview = () => call('transfer', 'preview', { file: file + '.untrusted' });
    const canceled = await preview();
    const unchanged = (await call('notes'))[0].title;
    const { token } = await preview();
    await call('transfer', 'import', { token, file: file + '.untrusted' });
    console.log(JSON.stringify({ canceled, unchanged, imported: (await call('notes'))[0].title, dialogs }));
  } finally { await close(); }
}

main(...process.argv.slice(-2)).catch(error => { console.error(error); process.exit(1); });
