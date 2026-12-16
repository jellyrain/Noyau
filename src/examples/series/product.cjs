const { join } = require('node:path');
const { defineModel, json, nullable } = require('../../packages/extension-contract');

const Season = defineModel('season', {
  season: 0, episodes: nullable(1), details: json({ titles: [] }), tags: [],
}, { unique: [['season']] });

function list(where, use) {
  return use(Season).get(where ?? {}, { orderBy: { season: 'asc' } });
}

const series = {
  id: 'series',
  models: [Season],
  operations: {
    list,
    seed(_, use) {
      const seasons = use(Season);
      seasons.insertIgnore(['season'], {
        season: 1, tags: ['已看', '收藏', '已看'], details: { titles: [{ number: 1, name: '启程' }] },
      });
      seasons.insertIgnore(['season'], { season: 2, episodes: null, details: { pending: true, titles: [] } });
      seasons.insertIgnore(['season'], { season: 3, episodes: 0 });
      return list({}, use);
    },
    publish(_, use) {
      use(Season).update({ season: 2 }, {
        episodes: 1, details: { titles: [{ number: 1, name: '归途' }] },
      });
      return list({}, use);
    },
  },
};

module.exports = { page: join(__dirname, 'ui'), modules: [series] };
