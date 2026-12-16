const { defineModel, InvalidDraft } = require('../../src/packages/extension-contract');
const { createPushModule, registerPush } = require('../../src/packages/push');

const Progress = defineModel('progress', { episode: 0 });
const Event = defineModel('event', { name: '' });
const updates = {
  id: 'updates', models: [Progress, Event],
  operations: {
    save({ episode, reminders, fail }, use) {
      const progress = use(Progress);
      if (!progress.update({}, { episode })) progress.create({ episode });
      use(Event).create({ name: '第' + episode + '集' });
      const records = reminders.map(input => registerPush(use, input));
      if (fail) throw new InvalidDraft('取消本次保存');
      return records;
    },
    ignoreConflict(input, use) {
      use(Progress).update({}, { episode: 7 });
      try {
        registerPush(use, input);
      } catch (error) {
        if (!(error instanceof InvalidDraft)) throw error;
      }
    },
    read(_, use) {
      return {
        progress: use(Progress).get({}).map(row => row.episode),
        events: use(Event).get({}).map(row => row.name).sort(),
      };
    },
  },
};

const reminder = { channel: 'inbox', target: '值班组', dedupKey: 'series-6', message: '第6集已更新' };

module.exports = { updates, reminder };

async function interruptSave() {
  const { openProduct } = require('../../src/packages/core');
  const [directory, page, phase] = process.argv.slice(-3);
  const contacts = [];
  const push = createPushModule([{
    id: 'inbox',
    availability() { contacts.push('检查收件箱'); return { available: true }; },
    send(input) { contacts.push(input); return { status: 'accepted', receipt: '42' }; },
  }], { reliable: true });
  function interrupt(records) {
    return new Promise(() => process.stdout.write(JSON.stringify({ phase, records, contacts }) + '\n',
      () => process.kill(process.pid, 'SIGKILL')));
  }
  const save = updates.operations.save;
  if (phase === 'before') updates.operations.save = (input, use) => interrupt(save(input, use));
  const owner = openProduct({ page, modules: [updates, push] }, directory);
  const response = await owner.handle(new Request('http://product/api/modules/updates/save', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ episode: 6, reminders: [reminder] }),
  }));
  if (!response.ok) throw new Error(await response.text());
  await interrupt((await response.json()).data);
}

if (require.main === module) interruptSave().catch(error => { console.error(error); process.exit(1); });
