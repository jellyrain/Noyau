const { setTimeout: delay } = require('node:timers/promises');
const { createPushModule } = require('../../src/packages/push');
const { updates, reminder } = require('./reliable-push-save.cjs');
const { openTaskHost } = require('./task-host.cjs');

async function main() {
  const [directory, page, phase, guarantee] = process.argv.slice(-4);
  const received = [];
  const delivered = Promise.withResolvers();
  function interrupt(record) {
    return new Promise(() => process.stdout.write(JSON.stringify({ record, received }) + '\n',
      () => process.kill(process.pid, 'SIGKILL')));
  }
  const push = createPushModule([{
    id: 'inbox',
    deduplicates: guarantee === 'deduplicate',
    availability() {
      if (phase === 'pending') return new Promise(() => {});
      return { available: true };
    },
    send({ target, message }, signal, id) {
      received.push({ target, message, id });
      if (phase === 'sending') return interrupt();
      delivered.resolve();
      return { status: 'accepted', receipt: '42' };
    },
  }], { reliable: true });
  const host = await openTaskHost({ page, modules: [updates, push], managementAccess: { push: { detail: 'local' } } }, directory);
  try {
    if (phase === 'pending' || phase === 'sending') {
      const [record] = await host.call('updates', 'save', { episode: 6, reminders: [reminder] });
      if (phase === 'pending') await interrupt(record);
      await new Promise(() => {});
    }
    if (phase === 'resume') await delivered.promise;
    let [record] = await host.read('push');
    while (phase === 'resume' && record.result.status !== 'accepted') {
      await delay(10);
      [record] = await host.read('push');
    }
    const detail = await host.call('push', 'detail', { id: record.id });
    console.log(JSON.stringify({ record, received, detail }));
  } finally {
    await host.close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
