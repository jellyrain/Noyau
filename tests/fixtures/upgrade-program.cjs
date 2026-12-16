const assert = require('node:assert/strict');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { join } = require('node:path');
const { defineModel } = require('../../src/packages/extension-contract');
const { createThemeModule } = require('../../src/packages/theme');
const { createTasksModule } = require('../../src/packages/tasks');

const Note = defineModel('note', { body: '' });
let confirmed;
let started = false;
let call, report;

function interrupt(mode, blocked) {
  fs.writeSync(1, JSON.stringify({ interrupted: mode, blocked }) + '\n');
  process.kill(process.pid, 'SIGKILL');
}

function pauseAfterVerification(probe) {
  // 只在候选子进程延长真实首次启动读回完成与同步提交之间的间隔，让两端的异步请求能在此时到达。
  const upgrade = require('../../src/packages/core/dist/upgrade');
  const { firstLaunch } = upgrade;
  upgrade.firstLaunch = (...args) => {
    const launch = firstLaunch(...args);
    const { verify } = launch;
    launch.verify = async read => {
      await verify(read);
      await probe();
    };
    return launch;
  };
}

function product(program, version, mode, task) {
  return {
    page: join(program, 'page'),
    upgrade: {
      version, timeoutMs: mode.includes('超时') ? 500 : mode === '慢迁移' ? 1500 : 30000,
      read: { module: 'notes', operation: 'list' },
      async confirm(actual, previous) {
        assert.deepEqual(previous, ['缺少原库', '空资料'].includes(mode) ? [] : ['升级前']);
        assert.deepEqual(actual, mode === '启动前超时' ? previous : previous.length ? ['迁移后'] : []);
        assert.equal((await call('notes/save', '不应保存')).status, 503);
        assert.equal((await call('theme/select', 'dark')).status, 503);
        assert.equal(started, false);
        if (mode === '拒绝' || mode === '缓存占用') return false;
        if (mode === '提前退出') process.exit(0);
        if (mode === '超时') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
        confirmed = true;
        return true;
      },
    },
    migration: version === '1.0' || ['启动前超时', '缺少可执行文件'].includes(mode) ? undefined : { version: 2, steps: { 1(dir) {
      const db = new DatabaseSync(join(dir, 'noyau.sqlite'));
      try { db.exec(`UPDATE "notes:note" SET body = '迁移后' WHERE body = '升级前'`); }
      finally { db.close(); }
      if (mode === '资料迁移') interrupt(mode);
      if (mode === '慢迁移') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1800);
      if (mode === '缺少原库') fs.unlinkSync(join(dir, 'noyau.sqlite'));
    } }, validate() {} },
    modules: [
      { id: 'notes', models: [Note], observable: ['list'], operations: {
        list(_, use) { return use(Note).get({}).map(note => note.body).sort(); },
        save(body, use) { use(Note).create({ body }); },
      } },
      createThemeModule({ themes: ['light', 'dark'], defaultTheme: 'light' }),
      createTasksModule([task ?? { name: '到期', trigger(submit) { started = true; void submit(); }, run() {} }]),
    ],
  };
}
exports.product = product;

exports.install = function (program, version) {
  fs.mkdirSync(join(program, 'page'), { recursive: true });
  fs.writeFileSync(join(program, 'page', 'index.html'), version);
  fs.writeFileSync(join(program, 'main.cjs'),
    `require(${JSON.stringify(__filename)}).main(__dirname, ${JSON.stringify(version)}).catch(error => { console.error(error); process.exit(1); });`);
};

exports.main = async function (program, version) {
  const [directory, mode, id] = process.argv.slice(-3);
  const log = join(program, '..', '到期任务.log');
  const executions = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  const due = Promise.withResolvers();
  const completed = Promise.withResolvers();
  const task = {
    name: '升级时到期',
    trigger(submit) {
      started = true;
      due.promise.then(submit).catch(completed.reject);
    },
    run() {
      fs.appendFileSync(log, version + '\n');
      completed.resolve();
    },
  };
  const checkUpgrade = mode === '确认后中断' || mode === '确认后放行';
  const entry = product(program, version, mode, checkUpgrade || mode === '核对升级' ? task : undefined);
  let blocked;
  if (checkUpgrade) {
    pauseAfterVerification(async () => {
      const [note, theme] = await Promise.all([
        call('notes/save', '不应保存'), call('theme/select', 'dark'), due.resolve(),
      ]);
      blocked = { note: note.status, theme: theme.status, scheduled: started, executions: executions() };
      if (mode === '确认后中断') interrupt(mode, blocked);
    });
  }
  if (version === '2.0' && ['启动前超时', '迁移前阻塞'].includes(mode)) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200);
  }
  const options = { upgradeId: id === '-' || mode === '漏传标识' ? undefined : id };
  let host;
  async function request(path, input = null, url = '') {
    const response = await fetch(url + '/api/modules/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    });
    return { status: response.status, data: response.ok ? (await response.json()).data : null };
  }
  if (process.versions.electron) {
    const { BrowserWindow, dialog } = require('electron');
    dialog.showMessageBox = async options => { report = options.message; };
    call = (path, input) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(
      '(' + request + ')(' + JSON.stringify(path) + ',' + JSON.stringify(input) + ')');
    host = await require('../../src/packages/desktop').runDesktop(entry, directory, options);
  } else {
    console.warn = message => { report = message; };
    const { serve } = require('../../src/packages/server');
    call = (path, input) => request(path, input, 'http://127.0.0.1:' + port);
    const { createServer } = require('node:net');
    const probe = createServer();
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const { port } = probe.address();
    await new Promise(resolve => probe.close(resolve));
    host = await serve(entry, directory, port, options);
  }
  if (mode === '保存') assert.equal((await call('notes/save', '升级前')).status, 200);
  if (mode === '另一产品') assert.equal((await call('notes/save', '另一产品的笔记')).status, 200);
  if (confirmed) assert.equal((await call('notes/save', '新版保存')).status, 200);
  if (blocked) {
    assert.equal((await call('theme/select', 'dark')).status, 200);
    await completed.promise;
  }
  const notes = (await call('notes/list')).data;
  assert.equal(started, true);
  const result = { version, notes, confirmed, report };
  if (checkUpgrade || mode === '核对升级') {
    result.blocked = blocked;
    result.theme = (await call('theme/current')).data;
    result.executions = executions();
  }
  console.log(JSON.stringify(result));
  if (process.versions.electron) require('electron').app.quit();
  else await host.close();
};
