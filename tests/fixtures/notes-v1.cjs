const { app, dialog } = require('electron');
const { writeFileSync } = require('node:fs');

const report = app.commandLine.getSwitchValue('upgrade-report');
if (report) {
  const show = dialog.showMessageBox.bind(dialog);
  dialog.showMessageBox = options => {
    if (options.type === 'warning') writeFileSync(report, options.message);
    return show(options);
  };
}

module.exports = require('./product.cjs');
