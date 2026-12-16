const { openTaskHost } = require('./task-host.cjs');
const { planClock } = require('./plan-clock.cjs');
const { createPlansProduct } = require('../../src/examples/plans/product.cjs');

async function main() {
  const [directory, phase] = process.argv.slice(-2);
  const create = phase === 'create';
  const clock = planClock(create ? '2026-06-01T08:30+08:00' : '2026-06-01T09:30+08:00');
  const { call, read, close } = await openTaskHost(createPlansProduct(clock), directory);
  try {
    const result = create ? await call('tasks', 'createPlan', {
      name: '检查更新', kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai',
    }) : { plans: await call('tasks', 'listPlans'), tasks: await read('tasks'), checks: await read('checks') };
    console.log(JSON.stringify(result));
  } finally { await close(); }
}

main().catch(error => { console.error(error); process.exit(1); });
