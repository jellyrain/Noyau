const { setTimeout: delay } = require('node:timers/promises');
const { createTasksModule } = require('../../src/packages/tasks');
const { createPushModule } = require('../../src/packages/push');
const { updates, reminder } = require('./reliable-push-save.cjs');
const { planClock } = require('./plan-clock.cjs');
const { openTaskHost, waitForSettledTasks } = require('./task-host.cjs');

async function main() {
  const [directory, page, phase, retry] = process.argv.slice(-4);
  const clock = planClock('2026-06-01T09:00:00Z');
  const saved = Promise.withResolvers();
  const notified = Promise.withResolvers();
  const started = [];
  const received = [];
  const push = createPushModule([{
    id: 'inbox',
    availability() { return phase === 'recover' ? { available: true } : new Promise(() => {}); },
    send(message) { received.push(message); return { status: 'accepted', receipt: '42' }; },
  }], { reliable: true });
  const tasks = createTasksModule([{
    name: '检查', timeoutMs: 3000, safeToRetry: retry === 'safe',
    async run({ id, call, report, signal }) {
      started.push(id);
      if (phase === 'recover') return;
      await call('updates', 'save', { episode: 6, reminders: [reminder] });
      await report({ stage: '已保存', completed: 6 });
      signal.addEventListener('abort', () => notified.resolve(), { once: true });
      saved.resolve();
      await new Promise(() => {});
    },
  }], { clock });
  const { call, read, close } = await openTaskHost({
    page, modules: [tasks, updates, push],
    managementAccess: { tasks: { run: 'local', detail: 'local', cancel: 'local' } },
  }, directory);
  if (phase === 'recover') {
    await waitForSettledTasks(read);
    while ((await read('push'))[0].result.status !== 'accepted') await delay(10);
  } else {
    const id = await call('tasks', 'run', { name: '检查' });
    await saved.promise;
    if (phase === 'cancel') await call('tasks', 'cancel', { id });
    else clock.set('2026-06-01T09:00:03Z');
    await notified.promise;
  }
  const [{ id }] = await read('tasks');
  const detail = await call('tasks', 'detail', { id });
  const business = await call('updates', 'read');
  const [message] = await read('push');
  const result = JSON.stringify({ started, received, detail, business, message });
  if (phase === 'recover') {
    console.log(result);
    await close();
  } else process.stdout.write(result + '\n', () => process.kill(process.pid, 'SIGKILL'));
}

main().catch(error => { console.error(error); process.exit(1); });
