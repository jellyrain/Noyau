const { parseArgs } = require('node:util');
const { createNotesProduct } = require('@noyau-example/notes');
const { version } = require('./package.json');

module.exports = (directory, args) => {
  const { values } = parseArgs({
    args, options: { ui: { type: 'string' }, 'onebot-config': { type: 'string' } },
  });
  const notes = createNotesProduct(values.ui, directory, values['onebot-config']);
  return {
    ...notes,
    modules: notes.modules.map(module => module.id === 'notes' ? { ...module, observable: ['get', 'list'] } : module),
    upgrade: {
      version, timeoutMs: 30000,
      read: { module: 'notes', operation: 'get', input: {} },
      confirm(actual, previous) { return JSON.stringify(actual) === JSON.stringify(previous); },
    },
  };
};
