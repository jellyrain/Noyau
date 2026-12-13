const { createNotesProduct } = require('@noyau-example/notes');
const { app, dialog } = require('electron');
const { readFileSync } = require('node:fs');
const { dirname } = require('node:path');
const { version } = require('./package.json');

module.exports = function product(directory, { format, update }) {
  const notes = createNotesProduct(app.commandLine.getSwitchValue('ui') || 'vue', directory, app.commandLine.getSwitchValue('onebot-config'));
  const desktop = {
    id: 'desktop',
    observable: ['info'],
    operations: {
      info() { return { version, directory, dataVersion: product.migration?.version ?? 1, format, electronVersion: process.versions.electron }; },
    },
    actions: {
      async upgrade() {
        try {
          const manifest = app.commandLine.getSwitchValue('update-manifest') || (await dialog.showOpenDialog({
            title: '请选择来自可信来源的更新清单',
            filters: [{ name: '发布清单', extensions: ['json'] }],
          })).filePaths[0];
          if (!manifest) return '';
          const items = JSON.parse(readFileSync(manifest, 'utf8'));
          const item = items.find(item => item.format === format && item.product === 'notes' && item.arch === process.arch);
          if (!item) return '未找到对应格式的更新包';
          update(dirname(manifest), item);
          return '正在升级…';
        } catch (error) { return error.message; }
      },
    },
  };
  const modules = notes.modules.map(module => module.id === 'notes' ? { ...module, observable: ['get', 'list'] } : module);
  const product = {
    ...notes, modules: [...modules, desktop],
    upgrade: {
      version, timeoutMs: 30000,
      read: { module: 'notes', operation: 'get', input: {} },
      confirm(actual, previous) { return JSON.stringify(actual) === JSON.stringify(previous); },
    },
  };
  return product;
};
