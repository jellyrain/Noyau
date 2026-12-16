const { setTimeout: delay } = require('node:timers/promises');
const { openTaskHost, waitForSettledTasks } = require('./task-host.cjs');
const { planClock } = require('./plan-clock.cjs');
const { createPlansProduct } = require('../../src/examples/plans/product.cjs');

async function main() {
  const [directory, at, schedules, advanceTo] = process.argv.slice(-4);
  const clock = planClock(at);
  const { call, read, close } = await openTaskHost(createPlansProduct(clock), directory);
  try {
    for (const schedule of JSON.parse(schedules)) await call('tasks', 'createPlan', schedule);
    const signal = AbortSignal.timeout(5000);
    if (advanceTo) {
      const count = (await read('tasks')).length;
      clock.set(advanceTo);
      while ((await read('tasks')).length === count) await delay(5, undefined, { signal });
    }
    const tasks = await waitForSettledTasks(read, signal);
    console.log(JSON.stringify({ plans: await call('tasks', 'listPlans'), tasks, checks: await read('checks') }));
  } finally { await close(); }
}

main().catch(error => { console.error(error); process.exit(1); });
