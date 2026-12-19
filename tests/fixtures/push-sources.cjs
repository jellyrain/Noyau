const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createLogsModule } = require('../../src/packages/core/dist/logs');
const { createDiagnosticsModule } = require('../../src/packages/core/dist/diagnostics');
const { createPushModule } = require('../../src/packages/push');
const { createTasksModule } = require('../../src/packages/tasks');
const { updates, reminder } = require('./reliable-push-save.cjs');
const { planClock } = require('./plan-clock.cjs');
const { openTaskHost, waitForSettledTasks } = require('./task-host.cjs');

async function main() {
  const [directory, page, phase] = process.argv.slice(-3);
  const clock = planClock(phase === 'write' ? '2026-06-01T00:00Z' : '2026-06-01T01:00Z');
  const name = '检查更新';
  const received = [];
  const push = createPushModule([{
    id: 'inbox',
    availability() { return { available: true }; },
    send({ target, message }, signal, id) {
      const first = !received.some(item => item.id === id);
      received.push({ id, target, message });
      if (target === '开发组' && first) return { status: 'failed', reason: '渠道繁忙', retryable: true };
      if (target === '产品组') return { status: 'failed', reason: '目标不存在' };
      return { status: 'accepted', receipt: target + ' 已收' };
    },
  }], { reliable: true });
  const tasks = createTasksModule([{
    name, merge: (left, right) => left.concat(right),
    async run({ input, call, report }) {
      await report({ stage: '已检查', completed: input.length });
      await call('updates', 'save', { episode: 6, reminders: input.map(target => ({ ...reminder, target })) });
      await call('logs', 'write', { module: 'updates', level: 'info', message: '已保存检查结果' });
    },
  }], { clock });
  const logs = createLogsModule({ directory: join(directory, '..', phase), maxFiles: 1, maxBytes: 120 });
  const diagnostics = createDiagnosticsModule({ directory: join(directory, '..', 'reports') });
  const { call, close } = await openTaskHost({
    page, modules: [updates, tasks, push, logs, diagnostics],
    managementAccess: {
      tasks: { run: 'local', createPlan: 'local', listPlans: 'local', planHistory: 'local', sourcePlans: 'local', detail: 'local' },
      push: { messagesForTask: 'local', sourceTask: 'local', detail: 'local' },
      logs: { list: 'local', write: 'local' },
      diagnostics: { export: 'local' },
    },
  }, directory);
  try {
    const info = () => call('logs', 'list', { module: 'updates', level: 'info' });
    let before, duplicate;
    if (phase === 'write') {
      const schedule = { name, kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' };
      await call('tasks', 'createPlan', { ...schedule, input: ['开发组', '测试组'] });
      await call('tasks', 'createPlan', { ...schedule, input: ['产品组'] });
      clock.set('2026-06-01T01:00Z');
      while (!(await call('tasks', 'listPlans')).every(plan => plan.lastRunId)) await delay(5);
      await waitForSettledTasks(call);
      duplicate = await call('tasks', 'run', { name, input: ['开发组'] });
      await waitForSettledTasks(call);
      while ((await call('push')).some(row => !['accepted', 'failed'].includes(row.result.status))) await delay(5);
      before = await info();
      await call('logs', 'write', { module: 'updates', level: 'debug', message: '下一次记录' });
    }
    const plans = await call('tasks', 'listPlans');
    const history = [];
    for (const { id, lastScheduledAt: at } of plans) {
      const trigger = await call('tasks', 'planHistory', { id, at });
      const task = await call('tasks', 'detail', { id: trigger.runId });
      const ids = await call('push', 'messagesForTask', { runId: task.id });
      const messages = [];
      for (const id of ids.sort()) {
        const detail = await call('push', 'detail', { id });
        const source = await call('push', 'sourceTask', { id });
        const origins = await call('tasks', 'sourcePlans', { id: source });
        messages.push({ detail, source, origins });
      }
      history.push({ trigger, task, messages });
    }
    const reports = [];
    if (phase === 'read') {
      const { id: planId, lastScheduledAt: at, lastRunId: runId } = plans[0];
      reports.push(await call('diagnostics', 'export', { planId, at }), await call('diagnostics', 'export', { runId }));
    }
    console.log(JSON.stringify({
      before, after: await info(), logs: await call('logs', 'list'), duplicate, received,
      history, reports, tasks: await call('tasks'), saved: await call('updates', 'read'),
    }));
  } finally { await close(); }
}

main().catch(error => { console.error(error); process.exit(1); });
