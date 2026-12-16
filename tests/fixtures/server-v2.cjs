const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const notes = require('./product.cjs');

function pause(stage) {
  fs.writeSync(1, stage + '\n');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
  throw new Error('未在指定阶段中断');
}

module.exports = (directory, args) => {
  const stage = fs.existsSync('scenario') && fs.readFileSync('scenario', 'utf8');
  if (stage === '准备更新') pause(stage);
  const product = notes(directory, args);
  product.migration = {
    version: 2,
    steps: { 1(path) {
      const db = new DatabaseSync(join(path, 'noyau.sqlite'));
      try { db.exec(`UPDATE "notes:note" SET body = '新版正文：' || body`); }
      finally { db.close(); }
    } },
    validate() {},
  };
  product.upgrade.confirm = (actual, previous) => {
    if (stage === '清理保护点') {
      if (JSON.stringify(actual) !== JSON.stringify(previous)) return false;
      const remove = fs.rmSync;
      fs.rmSync = (path, options) => {
        remove(path, options);
        if (path.startsWith(join(directory, '.noyau-migration-'))) pause(stage);
      };
      return true;
    }
    if (actual.length !== previous.length || !actual.every((note, i) =>
      note.title === previous[i].title && note.body === '新版正文：' + previous[i].body)) return false;
    if (stage === '拒绝就绪') {
      fs.writeSync(1, '产品拒绝就绪：' + actual[0].body + '\n');
      return false;
    }
    if (stage === '首次启动') queueMicrotask(() => pause(stage));
    return true;
  };
  const operations = product.modules[0].operations;
  if (stage === '读回失败') operations.get = () => { throw new Error('无法读取新版笔记'); };
  product.modules.push({
    id: 'report',
    operations: {},
    async background() { fs.writeFileSync('background-version', product.upgrade.version); },
  });
  const update = operations.update;
  operations.update = async (input, use) => {
    const count = update(input, use);
    fs.writeFileSync('saving', '');
    for (let i = 0; !fs.existsSync('finish'); i++) {
      if (i >= 500) throw new Error('未收到继续保存的指令');
      await delay(30);
    }
    return count;
  };
  return product;
};
