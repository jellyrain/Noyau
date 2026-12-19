const { createRequire } = require('node:module');
const { join } = require('node:path');
const fromHost = createRequire(require.resolve('../../src/packages/server/package.json'));
const { createSettingsModule } = fromHost('@rain-noyau/core/settings');

exports.settingsProduct = (settings = {}) => ({
  page: join(__dirname, 'management-page'),
  modules: [createSettingsModule({
    settings: {
      sort: {
        scope: 'data', type: 'string', default: 'updated',
        validate: value => ['title', 'created', 'updated'].includes(value) ? undefined : '不支持这种排序方式',
      },
      ...settings,
    },
  })],
  managementAccess: { settings: { get: 'local', set: 'local' } },
});
