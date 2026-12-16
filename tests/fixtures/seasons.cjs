const { defineModel } = require('../../src/packages/extension-contract');
const { openTaskHost } = require('./task-host.cjs');

const Season = defineModel('season', { work: '', season: 0, slug: '', id: 0, tags: [] }, {
  unique: [['work', 'season'], ['slug']],
});

const catalog = {
  id: 'catalog',
  models: [Season],
  operations: {
    create(fields, use) { return use(Season).create(fields); },
    get(where, use) { return use(Season).get(where); },
    update({ where, changes }, use) { return use(Season).update(where, changes); },
  },
};

module.exports = { Season, catalog };

async function main() {
  const [directory, page] = process.argv.slice(-2);
  const host = await openTaskHost({ page, modules: [catalog] }, directory);
  try {
    const seasons = await host.call('catalog', 'get', { work: 'A', season: 1 });
    console.log(JSON.stringify({ seasons }));
  } finally { await host.close(); }
}

if (process.versions.electron) main().catch(error => { console.error(error); process.exit(1); });
