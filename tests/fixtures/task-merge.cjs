const { setTimeout: delay } = require('node:timers/promises');
const { defineModel } = require('../../src/packages/extension-contract');
const { createTasksModule } = require('../../src/packages/tasks');
const { planClock } = require('./plan-clock.cjs');
const { openTaskHost, waitForSettledTasks } = require('./task-host.cjs');

async function main() {
  const [directory, page, retry, phase] = process.argv.slice(-4);
  const at = { waiting: '2026-06-01T00:00Z', running: '2026-06-01T01:00Z', recover: '2026-06-02T01:00Z' };
  const clock = planClock(at[phase]);
  const name = '检查更新';
  const group = '版本';
  const Result = defineModel('result', { run: '', scope: [] });
  const checks = { id: 'checks', models: [Result], operations: {
    save(input, use) { use(Result).create(input); },
    list(_, use) { return use(Result).get({}).map(({ run, scope }) => [run, scope]); },
  } };
  const started = Promise.withResolvers();
  async function hold() {
    started.resolve();
    await new Promise(() => {});
  }
  const tasks = createTasksModule([
    { name: '同步', group, run: hold },
    {
      name, group, safeToRetry: retry === 'safe',
      merge(left, right) { return left.concat(right).sort(); },
      async run({ id, input, call }) {
        if (phase === 'running') return hold();
        await call('checks', 'save', { run: id, scope: input });
      },
    },
  ], { clock });
  const { read, call, close } = await openTaskHost({
    page, modules: [checks, tasks],
    managementAccess: { tasks: { run: 'local', createPlan: 'local', listPlans: 'local', pausePlan: 'local', deletePlan: 'local' } },
  }, directory);
  const plans = () => call('tasks', 'listPlans');
  let id;
  if (phase === 'waiting') {
    await call('tasks', 'run', { name: '同步' });
    await started.promise;
    const daily = { name, kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' };
    const first = await call('tasks', 'createPlan', { ...daily, input: ['A'] });
    const second = await call('tasks', 'createPlan', { ...daily, input: ['B'] });
    clock.set(at.running);
    while (!(await plans()).every(plan => plan.lastRunId)) await delay(5);
    id = await call('tasks', 'run', { name, input: ['C'] });
    if (retry === 'manual') {
      await call('tasks', 'pausePlan', { id: first.id });
      await call('tasks', 'deletePlan', { id: second.id });
    }
  } else if (phase === 'running') {
    await started.promise;
    id = await call('tasks', 'run', { name, input: ['D'] });
  }
  const records = phase === 'recover' ? await waitForSettledTasks(read) : await read('tasks');
  const report = JSON.stringify({ id, records, plans: await plans(), checks: await read('checks') });
  if (phase !== 'recover') {
    process.stdout.write(report + '\n', () => process.kill(process.pid, 'SIGKILL'));
  } else {
    console.log(report);
    await close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
