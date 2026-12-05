const { defineModel } = require('../../src/packages/extension-contract');
const { createPushModule } = require('../../src/packages/push');
const { createTasksModule } = require('../../src/packages/tasks');
const { openTaskHost, waitForSettledTasks } = require('./task-host.cjs');

async function main() {
  const [directory, page, phase] = process.argv.slice(-3);
  const checks = [];
  const attempts = [];
  const ready = Promise.withResolvers();
  const Archive = defineModel('archive', { file: '' });
  const archives = { id: 'archives', models: [Archive], operations: {
    complete(_, use) { use(Archive).create({ file: '笔记.zip' }); },
    list(_, use) { return use(Archive).get({}).map(row => row.file); },
  } };
  const push = createPushModule([{
    id: 'team',
    availability() { checks.push('team'); return { available: true }; },
    async send({ target }) {
      attempts.push(target);
      if (target === '同事') return { status: 'accepted', receipt: '42' };
      if (target === '群组') return { status: 'failed', reason: '无权发送' };
      if (target === '收件箱') throw new Error('连接中断');
      if (phase === 'send') {
        await new Promise(() => process.stdout.write(JSON.stringify({ attempts }) + '\n', () => process.kill(process.pid, 'SIGKILL')));
      }
      return { status: 'unconfirmed', reason: '无回执' };
    },
  }, {
    id: 'offline',
    availability() { checks.push('offline'); return { available: false, reason: '本端未配置' }; },
    send() { attempts.push('不应发送'); },
  }]);
  const tasks = createTasksModule([{
    name: 'export-and-notify',
    trigger(submit) { ready.resolve(submit); },
    async run({ call }) {
      await call('archives', 'complete');
      await call('push', 'send', { channel: 'offline', target: '值班组', message: '导出完成' });
      for (const target of ['同事', '群组', '收件箱', '在途']) {
        await call('push', 'send', { channel: 'team', target, message: '导出完成' });
      }
    },
  }]);
  const host = await openTaskHost({ page, modules: [archives, push, tasks] }, directory);
  try {
    const submit = await ready.promise;
    if (phase === 'send') {
      await submit();
      await new Promise(() => {});
    }
    const runs = await waitForSettledTasks(host.read);
    console.log(JSON.stringify({ checks, attempts, runs, archives: await host.read('archives'), records: await host.read('push') }));
  } finally { await host.close(); }
}

main().catch(error => { console.error(error); process.exit(1); });
