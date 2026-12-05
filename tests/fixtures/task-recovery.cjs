const { defineModel } = require('../../src/packages/extension-contract');
const { createTasksModule } = require('../../src/packages/tasks');
const { openTaskHost, waitForSettledTasks } = require('./task-host.cjs');

async function main() {
  const [directory, page, retry, phase] = process.argv.slice(-4);
  const Stock = defineModel('stock', { count: 0, applied: [] });
  const inventory = { id: 'inventory', models: [Stock], operations: {
    addTen(id, use) {
      const stock = use(Stock);
      const [row] = stock.get({});
      if (!row) stock.create({ count: 10, applied: [id] });
      else if (!row.applied.includes(id)) stock.update({}, { count: row.count + 10, applied: [...row.applied, id] });
    },
    list(_, use) { return use(Stock).get({}); },
  } };
  const ready = Promise.withResolvers();
  const saved = Promise.withResolvers();
  const calls = [];
  const tasks = createTasksModule([{
    name: 'add-stock',
    ...(retry === 'safe' && { safeToRetry: true }),
    trigger(submit) { ready.resolve(submit); },
    async run({ id, call }) {
      calls.push(id);
      await call('inventory', 'addTen', id);
      if (phase === 'start') {
        saved.resolve();
        await new Promise(() => {});
      }
    },
  }]);
  const { read, close } = await openTaskHost({ page, modules: [inventory, tasks] }, directory);
  const submit = await ready.promise;
  if (phase === 'start') {
    await submit();
    await saved.promise;
  }
  const records = phase === 'start' ? await read('tasks') : await waitForSettledTasks(read);
  const report = { records, calls };
  if (phase === 'inspect') {
    report.stock = await read('inventory');
    console.log(JSON.stringify(report));
    await close();
  } else {
    process.stdout.write(JSON.stringify(report) + '\n', () => process.kill(process.pid, 'SIGKILL'));
  }
}

main().catch(error => { console.error(error); process.exit(1); });
