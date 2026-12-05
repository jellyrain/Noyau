const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { defineModel } = require('../../src/packages/extension-contract');
const { createTasksModule } = require('../../src/packages/tasks');
const { openTaskHost } = require('./task-host.cjs');

async function main() {
  const [directory, page, phase] = process.argv.slice(-3);
  const ready = Promise.withResolvers();
  const saved = Promise.withResolvers();
  const Memo = defineModel('memo', { text: '', trigger: '' });
  const product = { page, modules: [
    { id: 'memos', models: [Memo], operations: {
      save(input, use) { use(Memo).create(input); },
      list(_, use) { return use(Memo).get({}); },
    } },
    createTasksModule([{
      name: 'handoff',
      trigger(submit) { ready.resolve(submit); },
      async run({ id, signal, call }) {
        await call('memos', 'save', { text: phase, trigger: id });
        saved.resolve(id);
        if (phase === '持有端') await once(signal, 'abort');
      },
    }]),
  ] };
  const { read, close } = await openTaskHost(product, directory);
  try {
    const submit = await ready.promise;
    if (phase === '持有端') {
      await submit();
      await saved.promise;
      await submit();
    } else {
      const id = await saved.promise;
      while (!(await read('tasks')).some(record => record.id === id && record.status === 'completed')) await delay(10);
    }
    const report = JSON.stringify({ tasks: await read('tasks'), memos: await read('memos') });
    if (process.argv.includes('--interrupt')) {
      await new Promise(() => process.stdout.write(report + '\n', () => process.kill(process.pid, 'SIGKILL')));
    }
    console.log(report);
  } finally { await close(); }
}

main().catch(error => { console.error(error); process.exit(1); });
