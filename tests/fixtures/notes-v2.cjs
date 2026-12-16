const { DatabaseSync } = require('node:sqlite');
const { writeFileSync } = require('node:fs');
const { app } = require('electron');
const { join } = require('node:path');
const notes = require('./product.cjs');

module.exports = (directory, desktop) => {
  const product = notes(directory, desktop);
  product.window = {
    width: 900, height: 640, minWidth: 480, minHeight: 320,
    frame: false, titleBarStyle: 'hidden', backgroundColor: '#253648', controls: true,
  };
  product.migration = {
    version: 2,
    steps: { 1(path) {
      const db = new DatabaseSync(join(path, 'noyau.sqlite'));
      try {
        db.exec(`ALTER TABLE "notes:note" ADD COLUMN original TEXT;
          UPDATE "notes:note" SET original = body, body = '新版正文：' || body`);
      } finally { db.close(); }
    } },
    validate(path) {
      const db = new DatabaseSync(join(path, 'noyau.sqlite'), { readOnly: true });
      try {
        if (db.prepare(`SELECT 1 FROM "notes:note" WHERE body != '新版正文：' || original`).get()) throw new Error('转换失败');
      } finally { db.close(); }
    },
  };
  const reject = app.commandLine.getSwitchValue('reject-confirmation');
  if (reject) app.commandLine.removeSwitch('remote-debugging-port');
  product.upgrade.confirm = (actual, previous) => {
    if (reject) {
      writeFileSync(reject, JSON.stringify({ electronVersion: process.versions.electron, actual }));
      return false;
    }
    return actual.length === previous.length && actual.every((note, index) =>
      note.title === previous[index].title && note.body === '新版正文：' + previous[index].body);
  };
  return product;
};
