const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const { app } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const { createNotesProduct } = require('../../src/examples/notes');
const { serverCommand } = require('./unpack-server.cjs');

const [command, manifest] = process.argv.slice(-2);
const directory = resolve('data dir');
runDesktop(createNotesProduct('vue', directory), directory).then(() => {
  const result = spawnSync(...serverCommand(command, [manifest]), { windowsHide: true, encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 1, result.stderr);
  console.log(result.stderr);
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
