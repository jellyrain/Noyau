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
    async run({ id, call, report }) {
      calls.push(id);
      await call('inventory', 'addTen', id);
      await report({ stage: phase === 'start' ? '已保存库存' : '已核对库存' });
      if (phase === 'start') {
        saved.resolve();
        await new Promise(() => {});
      }
    },
  }]);
  const { read, call, close } = await openTaskHost({
    page, modules: [inventory, tasks], managementAccess: { tasks: { detail: 'local', retry: 'local' } },
  }, directory);
  const submit = await ready.promise;
  if (phase === 'start') {
    await submit();
    await saved.promise;
  }
  const records = phase === 'start' ? await read('tasks') : await waitForSettledTasks(read);
  const detail = await call('tasks', 'detail', { id: records[0].id });
  const report = { records, calls, detail };
  if (phase === 'recover') {
    report.retried = await call('tasks', 'retry', { id: detail.id, attempt: detail.attempts.at(-1).attempt });
  }
  if (phase === 'inspect') {
    report.stock = await read('inventory');
    console.log(JSON.stringify(report));
    await close();
  } else {
    process.stdout.write(JSON.stringify(report) + '\n', () => process.kill(process.pid, 'SIGKILL'));
  }
}

main().catch(error => { console.error(error); process.exit(1); });
