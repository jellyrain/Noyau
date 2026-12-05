const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const { promisify } = require('node:util');

const electron = createRequire(require.resolve('../../src/examples/desktop/package.json'))('electron');
const run = promisify(execFile);

async function runHostFixture(host, file, args, interrupt = false) {
  const command = [join(__dirname, file), ...args];
  if (host === electron && process.platform === 'linux') command.unshift('--no-sandbox');
  let stdout;
  if (interrupt) {
    await assert.rejects(run(host, command, { timeout: 20000 }), error => {
      stdout = error.stdout;
      return !error.killed && typeof stdout === 'string' && /^{"/m.test(stdout);
    });
  } else ({ stdout } = await run(host, command, { timeout: 20000 }));
  return JSON.parse(stdout.split(/\r?\n/).find(line => line.startsWith('{"')));
}

module.exports = { electron, runHostFixture };
