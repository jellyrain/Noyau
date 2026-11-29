const { createRequire } = require('node:module');
const { dirname, join } = require('node:path');

const fromServerExample = createRequire(require.resolve('../../src/examples/server/package.json'));
const fromServer = createRequire(fromServerExample.resolve('@rain-noyau/server'));
const fromCore = createRequire(fromServer.resolve('@rain-noyau/core'));
const { createCacheCleanup } = fromServer('@rain-noyau/core');
const { defineModel } = fromCore('@rain-noyau/extension-contract');

const Photo = defineModel('photo', { title: '', bytes: '' });
const Thumbnail = defineModel('thumbnail', { bytes: '' });
const Setting = defineModel('setting', { theme: '' });
const Task = defineModel('task', { key: '', status: '' });

function galleryProduct(directory) {
  return { page: join(dirname(directory), 'page'), modules: [{
    id: 'gallery',
    models: [Photo, Thumbnail, Setting, Task],
    operations: {
      save(bytes, use) {
        use(Photo).create({ title: '灰阶样本', bytes });
        use(Setting).create({ theme: '深色' });
        use(Task).create({ key: 'print-1', status: '待执行' });
      },
      read(_, use) {
        return {
          photo: use(Photo).get({})[0],
          settings: use(Setting).get({}),
          tasks: use(Task).get({}),
          thumbnails: use(Thumbnail).get({}).map(row => row.bytes),
        };
      },
      rebuild(_, use) {
        const original = Buffer.from(use(Photo).get({})[0].bytes, 'base64');
        const pixels = original.subarray(-4);
        const gray = Math.round(pixels.reduce((sum, pixel) => sum + pixel, 0) / pixels.length);
        const bytes = Buffer.concat([Buffer.from('P5\n1 1\n255\n'), Buffer.from([gray])]);
        use(Thumbnail).create({ bytes: bytes.toString('base64') });
      },
      clear: createCacheCleanup([Thumbnail]),
    },
  }] };
}

module.exports = { galleryProduct };

if (process.versions.electron) {
  const { app } = require('electron');
  const fromDesktop = createRequire(require.resolve('../../src/examples/desktop/package.json'));
  const directory = app.commandLine.getSwitchValue('data-dir');
  fromDesktop('@rain-noyau/desktop').runDesktop(galleryProduct(directory), directory)
    .catch(error => { console.error(error); app.exit(1); });
}
