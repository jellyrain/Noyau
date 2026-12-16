const { defineModel } = require('../../src/packages/extension-contract');
const { openTaskHost } = require('./task-host.cjs');

const Entry = defineModel('entry', { time: 0, title: '', read: false });
const where = { time: { gte: 1, lt: 24 }, title: { contains: '长安' } };
const entries = {
  id: 'entries',
  models: [Entry],
  operations: {
    seed(_, use) {
      const records = use(Entry);
      for (let time = 0; time <= 24; time++) records.create({ time, title: '长安十二时辰' });
      records.create({ time: 10, title: '平安' });
    },
    page(offset, use) {
      const records = use(Entry);
      const rows = records.get(where, { orderBy: { time: 'desc' }, limit: 10, offset });
      return { total: records.count(where), times: rows.map(row => row.time) };
    },
    mark(_, use) { return use(Entry).update(where, { read: true }); },
    clear(_, use) { return use(Entry).remove(where); },
    list(_, use) {
      return use(Entry).get({}, { orderBy: { time: 'asc' } }).map(({ time, title, read }) => ({ time, title, read }));
    },
  },
};

async function main() {
  const [directory, page, phase] = process.argv.slice(-3);
  const host = await openTaskHost({ page, modules: [entries] }, directory);
  const call = (op, input) => host.call('entries', op, input);
  try {
    if (phase === 'mark') {
      await call('seed');
      const pages = [];
      for (const offset of [0, 10, 20]) pages.push(await call('page', offset));
      console.log(JSON.stringify({ pages, marked: await call('mark') }));
    } else {
      const before = await call('list');
      const removed = await call('clear');
      console.log(JSON.stringify({ before, removed, after: await call('list'), page: await call('page', 0) }));
    }
  } finally { await host.close(); }
}

main().catch(error => { console.error(error); process.exit(1); });
