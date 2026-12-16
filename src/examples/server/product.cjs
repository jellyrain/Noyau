const { homedir } = require('node:os');
const { join } = require('node:path');
const { parseArgs } = require('node:util');
const { createNotesProduct } = require('@noyau-example/notes');
const { createUpdatesModule, manifestSource } = require('@rain-noyau/updates');
const { version } = require('./package.json');

module.exports = (directory, args) => {
  const { values } = parseArgs({
    args, options: { ui: { type: 'string' }, 'onebot-config': { type: 'string' }, 'updates-url': { type: 'string' } },
  });
  const notes = createNotesProduct(values.ui, directory, values['onebot-config']);
  const modules = notes.modules.map(module => module.id === 'notes' ? { ...module, observable: ['get', 'list'] } : module);
  if (values['updates-url']) {
    modules.push(createUpdatesModule({
      product: 'notes', version,
      source: manifestSource(values['updates-url']),
      directory: join(homedir(), '.noyau', 'downloads', 'notes'),
    }));
  }
  return {
    ...notes, modules,
    managementAccess: {
      ...notes.managementAccess,
      ...(values['updates-url'] && { updates: { check: 'local', status: 'local', download: 'local' } }),
    },
    upgrade: {
      version, timeoutMs: 30000,
      read: { module: 'notes', operation: 'get', input: {} },
      confirm(actual, previous) { return JSON.stringify(actual) === JSON.stringify(previous); },
    },
  };
};
