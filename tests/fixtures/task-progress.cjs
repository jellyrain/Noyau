const { once } = require('node:events');
const { defineModel } = require('../../src/packages/extension-contract');
const { createTasksModule } = require('../../src/packages/tasks');
const { openTaskHost, waitForSettledTasks } = require('./task-host.cjs');

async function main() {
  const [directory, page, phase] = process.argv.slice(-3);
  const first = phase === 'start' || phase === 'interrupt';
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
  const inputs = [];
  const tasks = createTasksModule([{
    name: 'process-items', safeToRetry: true,
    trigger(submit) { ready.resolve(submit); },
    async run({ id, input, signal, call, report }) {
      calls.push(id);
      inputs.push(input);
      const last = await call('progress', 'last', id);
      const total = input?.total ?? 100;
      for (let i = last + 1; i <= total; i++) {
        await call('progress', 'save', { task: id, last: i });
        items.push(i);
        if (i % 20 === 0) await report({ stage: '处理', completed: i, total });
        if (first && i === 60) {
          checkpoint.resolve();
          if (phase === 'interrupt') await new Promise(() => {});
          await once(signal, 'abort');
          signal.throwIfAborted();
        }
      }
    },
  }]);
  const { read, call, close } = await openTaskHost({
    page, modules: [progress, tasks],
    managementAccess: { tasks: { detail: 'local', run: 'local', cancel: 'local', retry: 'local' } },
  }, directory);
  const submit = await ready.promise;
  let beforeRetry;
  if (first) {
    const id = phase === 'start' ? await submit() :
      await call('tasks', 'run', { name: 'process-items', input: { total: 80 } });
    await checkpoint.promise;
    if (phase === 'interrupt') await call('tasks', 'cancel', { id });
  } else if (phase === 'retry') {
    const [{ id }] = await waitForSettledTasks(read);
    beforeRetry = await call('tasks', 'detail', { id });
    await call('tasks', 'retry', { id, attempt: beforeRetry.attempts.at(-1).attempt });
  }
  const records = first ? await read('tasks') : await waitForSettledTasks(read);
  const detail = await call('tasks', 'detail', { id: records[0].id });
  const result = JSON.stringify({ records, calls, items, inputs, beforeRetry, detail });
  if (phase === 'interrupt') return process.stdout.write(result + '\n', () => process.kill(process.pid, 'SIGKILL'));
  console.log(result);
  await close();
}

main().catch(error => { console.error(error); process.exit(1); });
