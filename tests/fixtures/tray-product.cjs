const { defineModel } = require('../../src/packages/extension-contract');
const { createTasksModule } = require('../../src/packages/tasks');

const Note = defineModel('note', { task: '', text: '' });

exports.trayProduct = function (page, trigger = () => {}, writing = () => {}) {
  return { page, modules: [
    { id: 'notes', models: [Note], operations: {
      async save(input, use) {
        use(Note).create(input);
        await writing(input);
      },
      list(_, use) { return use(Note).get({}); },
    } },
    createTasksModule([{
      name: 'check', trigger,
      async run({ id, call }) {
        await call('notes', 'save', { task: id, text: '有更新' });
      },
    }]),
  ] };
};
