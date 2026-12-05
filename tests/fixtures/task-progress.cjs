const { once } = require('node:events');
const { defineModel } = require('../../src/packages/extension-contract');
const { createTasksModule } = require('../../src/packages/tasks');
const { openTaskHost, waitForSettledTasks } = require('./task-host.cjs');

async function main() {
  const [directory, page, phase] = process.argv.slice(-3);
  const Progress = defineModel('progress', { task: '', last: 0 });
  const progress = { id: 'progress', models: [Progress], operations: {
    last(task, use) { return use(Progress).get({ task })[0]?.last ?? 0; },
    save({ task, last }, use) {
      if (!use(Progress).update({ task }, { last })) use(Progress).create({ task, last });
    },
  } };
  const ready = Promise.withResolvers();
  const checkpoint = Promise.withResolvers();
  const calls = [];
  const items = [];
  const tasks = createTasksModule([{
    name: 'process-items', safeToRetry: true,
    trigger(submit) { ready.resolve(submit); },
    async run({ id, signal, call }) {
      calls.push(id);
      const last = await call('progress', 'last', id);
      for (let i = last + 1; i <= 100; i++) {
        await call('progress', 'save', { task: id, last: i });
        items.push(i);
        if (phase === 'start' && i === 60) {
          checkpoint.resolve();
          await once(signal, 'abort');
          signal.throwIfAborted();
        }
      }
    },
  }]);
  const { read, close } = await openTaskHost({ page, modules: [progress, tasks] }, directory);
  const submit = await ready.promise;
  if (phase === 'start') {
    await submit();
    await checkpoint.promise;
  }
  const records = phase === 'start' ? await read('tasks') : await waitForSettledTasks(read);
  console.log(JSON.stringify({ records, calls, items }));
  await close();
}

main().catch(error => { console.error(error); process.exit(1); });
