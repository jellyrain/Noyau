const { createRequire } = require('node:module');

const fromNotes = createRequire(require.resolve('../../src/examples/notes/package.json'));
const fromServerExample = createRequire(require.resolve('../../src/examples/server/package.json'));
const fromServer = createRequire(fromServerExample.resolve('@rain-noyau/server'));

exports.openProduct = fromServer('@rain-noyau/core').openProduct;
exports.defineModel = fromNotes('@rain-noyau/extension-contract').defineModel;
exports.createTransferModule = fromNotes('@rain-noyau/transfer').createTransferModule;
exports.createNotesProduct = require('../../src/examples/notes').createNotesProduct;
