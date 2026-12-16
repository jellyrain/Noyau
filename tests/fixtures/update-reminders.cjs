const { setTimeout: delay } = require('node:timers/promises');
const { openTaskHost, waitForSettledTasks } = require('./task-host.cjs');
const { planClock } = require('./plan-clock.cjs');
const { createPlansProduct } = require('../../src/examples/plans/product.cjs');

async function main() {
  const [directory, phase] = process.argv.slice(-2);
  const clock = planClock('2026-06-01T00:30Z');
  const due = '2026-06-04T03:00Z';
  if (phase !== 'waiting') clock.set(due);
  const received = [];
  const hang = () => new Promise(() => {});
  const channel = {
    id: 'inbox',
    availability() {
      if (phase === 'saved') return hang();
      if (phase === 'offline') return { available: false, reason: '收件箱离线' };
      return { available: true };
    },
    send(input, signal, id) {
      received.push({ ...input, id });
      if (phase === 'sending') return hang();
      return { status: 'accepted', receipt: input.target + ' 已收' };
    },
  };
  function readRelease(input) {
    if (phase === 'waiting' || (phase === 'before' && input !== null)) return hang();
    return input === null ? { latest: 1 } : { latest: 2, preview: 3 };
  }
  const product = createPlansProduct(clock, { channel, readRelease });
  const { read, call, close } = await openTaskHost(product, directory);
  const plans = () => call('tasks', 'listPlans');
  const name = '检查更新';
  let first, id;
  if (phase === 'waiting') {
    first = await call('tasks', 'run', { name });
    const daily = { name, kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai', input: '日常' };
    await call('tasks', 'createPlan', daily);
    await call('tasks', 'createPlan', { ...daily, time: '10:00' });
    clock.set(due);
    while (!(await plans()).every(row => row.lastRunId)) await delay(5);
    id = await call('tasks', 'run', { name, input: '预览' });
  } else if (phase === 'before') {
    const [{ lastRunId }] = await plans();
    while (!(await read('tasks')).some(row => row.id === lastRunId && row.status === 'running')) await delay(5);
  } else {
    await waitForSettledTasks(read);
    if (phase === 'offline') {
      while ((await read('push')).some(row => !row.result.reason)) await delay(5);
    } else if (phase === 'sending') {
      while (!received.length) await delay(5);
    } else if (phase === 'resume') {
      while ((await read('push')).some(row => row.result.status === 'pending')) await delay(5);
    }
  }
  const report = JSON.stringify({
    first, id, tasks: await read('tasks'), plans: await plans(), checks: await read('checks'),
    updates: await call('checks', 'updates'), records: await read('push'), received,
  });
  if (phase !== 'resume') {
    process.stdout.write(report + '\n', () => process.kill(process.pid, 'SIGKILL'));
  } else {
    console.log(report);
    await close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
