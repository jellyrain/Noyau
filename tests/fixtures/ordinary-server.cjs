const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { serve } = require('@rain-noyau/server');
const { createUpdatesModule } = require('@rain-noyau/updates');
const { version } = require('./package.json');

async function main() {
  const page = join(__dirname, 'ui');
  const title = readFileSync(join(page, 'index.html'), 'utf8');
  const noyauVersion = require('@rain-noyau/server/package.json').version;
  const platform = process.platform === 'win32' ? 'windows' : 'ubuntu';
  const format = platform === 'windows' ? 'zip' : 'tar.gz';
  const item = {
    product: 'hello', version: '1.3.0', runtime: 'server', arch: process.arch, platform, format,
    file: ['hello', '1.3.0', 'server', platform, process.arch].join('-') + '.' + format,
    nodeVersion: process.versions.node, noyauVersion, sha256: createHash('sha256').update(title).digest('hex'),
  };
  const updates = createUpdatesModule({
    product: 'hello', version, directory: 'downloads', source: async () => [{ item, url: server.url }],
  });
  const server = await serve({
    page, modules: [updates], managementAccess: { updates: { check: 'local', download: 'local', status: 'local' } },
  }, process.argv[2], Number(process.argv[3]));
  try {
    async function call(name) {
      const response = await fetch(server.url + '/api/modules/updates/' + name, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null',
      });
      return (await response.json()).data;
    }
    await call('check');
    await call('download');
    let result;
    const signal = AbortSignal.timeout(5000);
    do {
      await delay(10, undefined, { signal });
      result = await call('status');
    } while (result.status === 'downloading');
    console.log(JSON.stringify({
      version, noyauVersion, nodeVersion: process.versions.node, arch: process.arch, title,
      api: typeof serve, args: process.argv.slice(2), editor: require('editor'),
      status: result.status, canUpdateInPlace: result.canUpdateInPlace,
    }));
  } finally { await server.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
