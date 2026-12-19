const { existsSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join } = require('node:path');

const fromNotes = createRequire(require.resolve('../../src/examples/notes/package.json'));
const fromServerExample = createRequire(require.resolve('../../src/examples/server/package.json'));
const fromServer = createRequire(fromServerExample.resolve('@rain-noyau/server'));

exports.openProduct = fromServer('@rain-noyau/core').openProduct;
exports.defineModel = fromNotes('@rain-noyau/extension-contract').defineModel;
exports.createTransferModule = fromNotes('@rain-noyau/transfer').createTransferModule;
exports.createNotesProduct = require('../../src/examples/notes').createNotesProduct;
exports.push = fromNotes('@rain-noyau/push');
exports.tasks = existsSync(join(__dirname, '../../src/packages/tasks/package.json'))
  ? require('../../src/packages/tasks')
  : require('@rain-noyau/tasks');
