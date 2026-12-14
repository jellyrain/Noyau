const fs = require('node:fs');
const { basename, dirname, join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { defineModel } = require('../../src/packages/extension-contract');
const { createTasksModule } = require('../../src/packages/tasks');
const { openTaskHost } = require('./task-host.cjs');

const Note = defineModel('note', { body: '' });
const notes = { id: 'notes', models: [Note], operations: {
  list(_, use) { return use(Note).get({}).map(row => row.body); },
  save(body, use) { use(Note).create({ body }); },
} };
const tasks = createTasksModule([]);
tasks.operations.seed = (_, use) => use(tasks.models[0]).create({ name: '旧扩展任务', status: 'pending' }).$ref;
module.exports = { notes, tasks };

async function main() {
  const [directory, page, mode] = process.argv.slice(-3);
  if (process.versions.electron) {
    require('electron').dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
  }
  function interrupt() {
    fs.writeSync(1, JSON.stringify({ interrupted: mode }) + '\n');
    process.kill(process.pid, 'SIGKILL');
  }
  if (mode === '安装中' || mode === '还原文件中') {
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      rename(from, to);
      if (basename(dirname(from)) === (mode === '安装中' ? 'candidate' : 'original')) interrupt();
    };
  }
  if (mode === '清理副本中') {
    const remove = fs.rmSync;
    fs.rmSync = (path, options) => {
      if (basename(path).startsWith('.noyau-migration-')) {
        remove(join(path, 'candidate'), { recursive: true, force: true });
        interrupt();
      }
      return remove(path, options);
    };
  }
  const migration = { version: 3, steps: {
    1(dir) {
      const db = new DatabaseSync(join(dir, 'noyau.sqlite'));
      try { db.exec(`UPDATE "notes:note" SET body = '第二版'; DROP TABLE "tasks:run"`); }
      finally { db.close(); }
      fs.writeFileSync(join(dir, '附件'), '改写后的附件');
      fs.rmSync(join(dir, '未分类'), { recursive: true });
    },
    2(dir) {
      fs.writeFileSync(join(dir, '设置'), '新设置');
      if (mode === '第二步中') interrupt();
    },
  }, validate() {} };
  const product = { page, modules: [notes] };
  if (mode === '核对') product.modules.push(tasks);
  else product.migration = migration;
  try {
    const { read, close } = await openTaskHost(product, directory);
    try {
      if (mode !== '核对') throw new Error('应在指定时点中断或报告失败');
      console.log(JSON.stringify({
        notes: await read('notes'), tasks: await read('tasks'),
        attachment: [...fs.readFileSync(join(directory, '附件'))],
        setting: fs.readFileSync(join(directory, '设置'), 'utf8'),
        unclassified: fs.readFileSync(join(directory, '未分类', '原文'), 'utf8'),
      }));
    } finally { await close(); }
  } catch (error) {
    if (mode !== '读取失败报告') throw error;
    console.log(JSON.stringify({ message: error.message }));
    if (process.versions.electron) require('electron').app.quit();
  }
}
if (process.versions.electron || require.main === module) main().catch(error => { console.error(error); process.exit(1); });
