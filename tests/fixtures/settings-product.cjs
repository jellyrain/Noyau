const { createRequire } = require('node:module');
const { join } = require('node:path');
const fromHost = createRequire(require.resolve('../../src/packages/server/package.json'));
const { createSettingsModule } = fromHost('@rain-noyau/core/settings');

exports.settingsProduct = (settings = {}, local) => ({
  page: join(__dirname, 'management-page'),
  modules: [createSettingsModule({
    local,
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

exports.localSettingsProduct = directory => exports.settingsProduct({
  proxy: { scope: 'local', type: 'string', default: 'direct' },
  width: { scope: 'desktop', type: 'number', default: 760 },
  port: {
    scope: 'server', type: 'number', default: 3210,
    validate: n => Number.isInteger(n) && n > 0 && n <= 65535 ? undefined : '端口无效',
  },
}, { product: 'reader', directory });
