const { join } = require('node:path');

const currentPackages = join(__dirname, '../../../src/packages');

function createProduct(file, packages = currentPackages) {
  const { defineModel } = require(join(packages, 'extension-contract'));
  const { createTransferModule } = require(join(packages, 'transfer'));
  const Note = defineModel('note', { title: '', body: '' });
  const notes = {
    id: 'notes',
    models: [Note],
    operations: {
      save(input, use) { return use(Note).create(input); },
      get(_, use) { return use(Note).get({}); },
    },
  };
  const transfer = createTransferModule({
    product: 'history-notes',
    file,
    defaultTags: ['笔记'],
    fields: { 'notes:note': { title: ['笔记'], body: ['笔记'] } },
  });
  return { page: join(__dirname, 'page'), modules: [notes, transfer] };
}

module.exports = { createProduct };

if (process.versions.electron) {
  const [directory, file] = process.argv.slice(-2);
  require(join(currentPackages, 'desktop')).runDesktop(createProduct(file), directory)
    .catch(error => { console.error(error); require('electron').app.exit(1); });
}
