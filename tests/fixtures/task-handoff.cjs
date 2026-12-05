const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { defineModel } = require('../../src/packages/extension-contract');
const { createTasksModule } = require('../../src/packages/tasks');

async function main() {
  const [directory, page, phase] = process.argv.slice(-3);
  const ready = Promise.withResolvers();
  const saved = Promise.withResolvers();
  const Memo = defineModel('memo', { text: '', trigger: '' });
  const product = { page, modules: [
    { id: 'memos', models: [Memo], operations: {
      save(input, use) { use(Memo).create(input); },
      list(_, use) { return use(Memo).get({}); },
    } },
    createTasksModule([{
      name: 'handoff',
      trigger(submit) { ready.resolve(submit); },
      async run({ id, signal, call }) {
        await call('memos', 'save', { text: phase, trigger: id });
        saved.resolve(id);
        if (phase === '持有端') await once(signal, 'abort');
      },
    }]),
  ] };
  let read, close;
  const request = { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' };
  if (process.versions.electron) {
    const { app } = require('electron');
    const window = await require('../../src/packages/desktop').runDesktop(product, directory);
    read = id => window.webContents.executeJavaScript(
      `fetch('/api/modules/${id}/list', ${JSON.stringify(request)}).then(r => r.json()).then(r => r.data)`);
    close = () => app.quit();
  } else {
    const server = await require('../../src/packages/server').serve(product, directory, 0);
    read = async id => (await (await fetch(server.url + '/api/modules/' + id + '/list', request)).json()).data;
    close = server.close;
  }
  try {
    const submit = await ready.promise;
    if (phase === '持有端') {
      await submit();
      await saved.promise;
      await submit();
    } else {
      const id = await saved.promise;
      while (!(await read('tasks')).some(record => record.id === id && record.status === 'completed')) await delay(10);
    }
    const report = JSON.stringify({ tasks: await read('tasks'), memos: await read('memos') });
    if (process.argv.includes('--interrupt')) {
      await new Promise(() => process.stdout.write(report + '\n', () => process.kill(process.pid, 'SIGKILL')));
    }
    console.log(report);
  } finally { await close(); }
}

main().catch(error => { console.error(error); process.exit(1); });
