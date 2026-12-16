const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createUpdatesModule, manifestSource } = require('../../src/packages/updates');
const { openTaskHost } = require('./task-host.cjs');

async function main() {
  const [root, base] = process.argv.slice(-2);
  const updates = createUpdatesModule({
    product: 'notes', version: '1.2.0', directory: join(root, 'downloads'),
    source: signal => manifestSource(base + '/' + sample + '/manifest.json')(signal),
  });
  const host = await openTaskHost({
    page: join(__dirname, 'management-page'),
    modules: [updates, { id: 'notes', operations: { version: () => '1.2.0' } }],
    managementAccess: { updates: { check: 'local', download: 'local', status: 'local' } },
  }, join(root, 'data'));
  const result = {};
  let sample;
  for (sample of ['mismatch', 'broken', 'corrupted', 'valid']) {
    const checked = await host.call('updates', 'check');
    let status = checked;
    if (checked.status === 'available') {
      status = await host.call('updates', 'download');
      while (status.status === 'downloading') {
        await delay(5);
        status = await host.call('updates', 'status');
      }
    }
    result[sample] = { checked, status, running: await host.call('notes', 'version') };
  }
  console.log(JSON.stringify(result));
  await host.close();
}

main().catch(error => { console.error(error); process.exit(1); });
