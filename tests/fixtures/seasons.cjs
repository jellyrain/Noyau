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
  observable: ['history'],
  operations: {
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

module.exports = { Season, catalog };

async function main() {
  const [directory, page] = process.argv.slice(-2);
  const host = await openTaskHost({ page, modules: [catalog] }, directory);
  try {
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
