const { join } = require('node:path');
const { createPushModule } = require('../../packages/push');
const { createDesktopChannel } = require('../../packages/push-desktop');

exports.createProduct = function (channels = []) {
  const notifications = createDesktopChannel({ title: '更新提醒' });
  const push = createPushModule([notifications, ...channels], { managed: true, reliable: true });
  const tray = process.versions.electron ? {
    icon: require('electron').nativeImage.createFromBitmap(
      Buffer.alloc(16 * 16 * 4, Buffer.from([0x80, 0x65, 0x01, 0xff])), { width: 16, height: 16 }
    ),
    tooltip: '更新提醒',
  } : undefined;
  return {
    tray,
    window: { controls: true },
    page: join(__dirname, 'ui'),
    notifications,
    modules: [{ ...push, management: [...push.management, 'list'] }],
    managementAccess: { push: {
      channels: 'local', configure: 'local', setEnabled: 'local', testConnection: 'local',
      testSend: 'local', send: 'local', list: 'local',
    } },
  };
};
