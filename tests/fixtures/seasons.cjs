const { defineModel } = require('../../src/packages/extension-contract');
const { openTaskHost } = require('./task-host.cjs');

const Season = defineModel('season', { work: '', season: 0, slug: '', episode: 0, id: 0, tags: [] }, {
  unique: [['work', 'season'], ['slug']],
});

const Episode = defineModel('episode', { work: '', season: 0, episode: 0, title: '' }, {
  unique: [['work', 'season', 'episode']],
});
const Reminder = defineModel('reminder', { event: '' });

const catalog = {
  id: 'catalog',
  models: [Season, Episode, Reminder],
  observable: ['history', 'list'],
  operations: {
    list(_, use) { return use(Season).get({}, { orderBy: { season: 'asc' } }); },
    save(items, use) { return use(Season).batch(items); },
    create(fields, use) { return use(Season).create(fields); },
    upsert({ key, fields }, use) { return use(Season).upsert(key, fields); },
    insertIgnore({ key, fields }, use) { return use(Season).insertIgnore(key, fields); },
    discover(fields, use) {
      const result = use(Episode).insertIgnore(['work', 'season', 'episode'], fields);
      if (result.status === 'created') use(Reminder).create({ event: result.record.$ref });
      return result;
    },
    history(_, use) {
      return { events: use(Episode).get({}), reminders: use(Reminder).get({}) };
    },
    get(where, use) { return use(Season).get(where); },
    update({ where, changes }, use) { return use(Season).update(where, changes); },
  },
};

const conflictingBatch = [
  { operation: 'create', fields: { work: 'A', season: 2, slug: 'a2' } },
  { operation: 'upsert', key: ['slug'], fields: { slug: 'a1', episode: 9 } },
  { operation: 'insertIgnore', key: ['work', 'season'], fields: { work: 'A', season: 2, slug: 'a1' } },
];

function batchProduct(page, receipt = {}) {
  const { createTasksModule } = require('../../src/packages/tasks');
  const tasks = createTasksModule([{
    name: '更新进度',
    async run({ call }) {
      receipt.saved = await call('catalog', 'save', [
        { operation: 'upsert', key: ['slug'], fields: { work: 'A', season: 1, slug: 'a1', episode: 5 } },
        { operation: 'upsert', key: ['slug'], fields: { slug: 'a1', episode: 6 } },
      ]);
      try {
        await call('catalog', 'save', conflictingBatch);
      } catch (error) {
        receipt.rejected = error.message;
      }
    },
  }]);
  return { page, modules: [catalog, tasks], managementAccess: { tasks: { run: 'local' } } };
}

module.exports = { Season, catalog, batchProduct, conflictingBatch };

async function main() {
  const [directory, page] = process.argv.slice(-2);
  const batch = process.argv.at(-3) === 'batch';
  const host = await openTaskHost(batch ? batchProduct(page) : { page, modules: [catalog] }, directory);
  try {
    if (batch) {
      const before = await host.read('catalog');
      const saved = await host.call('catalog', 'save', [
        { operation: 'upsert', key: ['slug'], fields: { slug: 'a1', episode: 7 } },
        { operation: 'insertIgnore', key: ['slug'], fields: { slug: 'a1', episode: 8 } },
      ]);
      const rejected = await host.call('catalog', 'save', conflictingBatch).catch(error => error.message);
      console.log(JSON.stringify({ before, saved, rejected, after: await host.read('catalog') }));
      return;
    }
    const where = { work: 'A', season: 1 };
    const seasons = await host.call('catalog', 'get', where);
    const result = { seasons };
    if (process.argv.at(-3) === 'retry') {
      const fields = { ...where, episode: 6 };
      result.progress = await host.call('catalog', 'upsert', { key: ['work', 'season'], fields });
      result.event = await host.call('catalog', 'discover', { ...fields, title: '重试' });
      result.history = await host.call('catalog', 'history');
    }
    console.log(JSON.stringify(result));
  } finally { await host.close(); }
}

if (process.versions.electron) main().catch(error => { console.error(error); process.exit(1); });
