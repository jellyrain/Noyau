const { createNotesProduct } = require('../../src/examples/notes');
const { createTasksModule } = require('../../src/packages/tasks');

function createProduct(directory) {
  const product = createNotesProduct('vue', directory);
  const ready = Promise.withResolvers();
  product.modules.push(createTasksModule([{
    name: '导出笔记',
    trigger(submit) { ready.resolve(submit); },
    async run({ call }) { await call('transfer', 'export', { tags: ['笔记'] }); },
  }]), {
    id: 'schedule',
    operations: {},
    actions: { async due() { return (await ready.promise)(); } },
  });
  return product;
}

module.exports = { createProduct };

if (process.versions.electron) {
  const directory = process.argv.at(-1);
  require('../../src/packages/desktop').runDesktop(createProduct(directory), directory)
    .catch(error => { console.error(error); require('electron').app.exit(1); });
}
