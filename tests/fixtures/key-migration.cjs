const { defineModel } = require('../../src/packages/extension-contract');
const { openTaskHost } = require('./task-host.cjs');

const Legacy = defineModel('season', { work: '', season: 0, episode: 0, slug: '' });
const Season = defineModel('season', Legacy.defaults, { unique: [['work', 'season'], ['slug']] });

function product(page, version, resolveDuplicates = true) {
  const model = version === 1 ? Legacy : Season;
  const series = { id: 'series', models: [model], operations: {
    save(input, use) { return use(model).create(input); },
    list(_, use) { return use(model).get({}, { orderBy: { episode: 'desc' } }); },
  } };
  if (version === 1) return { page, modules: [series] };
  const migration = { version, steps: {
    1(_, use) {
      use('series', Legacy).update({ work: '旧名称' }, { work: '星空' });
    },
    2(_, use) {
      const seasons = use('series', Legacy);
      const [latest, ...older] = seasons.get({ work: '星空', season: 1 }, { orderBy: { episode: 'desc' } });
      seasons.update({ $ref: latest.$ref }, { slug: 'star-1' });
      if (resolveDuplicates) {
        for (const row of older) seasons.remove({ $ref: row.$ref });
      }
    },
  }, validate() {} };
  return { page, modules: [series], migration };
}

exports.product = product;

async function main() {
  if (process.versions.electron) {
    require('electron').dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
  }
  const [directory, page, version] = process.argv.slice(-3);
  const host = await openTaskHost(product(page, Number(version)), directory);
  try {
    const records = await host.call('series');
    const result = { records };
    if (version === '3') {
      try { await host.call('series', 'save', { work: '星空', season: 2, slug: 'star-1' }); }
      catch (error) { result.conflict = error.message; }
    }
    console.log(JSON.stringify(result));
  } finally { await host.close(); }
}

if (process.versions.electron || require.main === module) main().catch(error => { console.error(error); process.exit(1); });
