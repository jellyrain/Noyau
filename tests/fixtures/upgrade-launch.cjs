const fs = require('node:fs');
const { basename, join } = require('node:path');
const { install, product } = require('./upgrade-program.cjs');
const [root, host, mode] = process.argv.slice(-3);
const installation = join(root, 'app');
const directory = join(root, '资料');

function interrupt() {
  fs.writeSync(1, JSON.stringify({ interrupted: mode }) + '\n');
  process.kill(process.pid, 'SIGKILL');
}

if (mode === '程序替换') {
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (from === join(installation, 'current')) interrupt();
  };
}
if (mode === '短暂占用程序') {
  const rename = fs.renameSync;
  const busy = new Set(['current', 'candidate']);
  fs.renameSync = (from, to) => {
    if (busy.delete(basename(from))) {
      throw Object.assign(new Error('文件仍在使用'), { code: 'EBUSY' });
    }
    rename(from, to);
  };
}
if (['资料迁移', '确认后中断'].includes(mode)) {
  const { spawn } = require('node:child_process');
  require('node:child_process').spawn = (...args) => {
    const child = spawn(...args);
    child.once('exit', () => process.kill(process.pid, 'SIGKILL'));
    return child;
  };
}
if (mode === '清理' || mode === '缓存占用') {
  const remove = fs.rmSync;
  fs.rmSync = (path, options) => {
    if (mode === '缓存占用' && path === join(installation, '.noyau-upgrade', 'packages')) {
      throw Object.assign(new Error('更新包仍在使用'), { code: 'EPERM' });
    }
    remove(path, options);
    if (mode === '清理' && path === join(installation, '.noyau-upgrade', 'previous')) process.kill(process.pid, 'SIGKILL');
  };
}

const { launchProduct } = require('../../src/packages/core');
launchProduct({
  installation, directory,
  command(program, data, id) {
    if (id && mode === '缺少可执行文件') return [join(program, 'missing')];
    const args = [join(program, 'main.cjs'), data, mode, id ?? '-'];
    if (process.platform === 'linux' && host !== process.execPath) args.unshift('--no-sandbox');
    return [host, ...args];
  },
  update: ['保存', '重开', '核对升级', '另一产品'].includes(mode) ? undefined : {
    load: program => product(program, fs.readFileSync(join(program, 'page', 'index.html'), 'utf8'), mode),
    inspect: ['迁移前阻塞', '慢迁移'].includes(mode) ? async () => ({
      dataVersion: 2, timeoutMs: 1500, startupTimeoutMs: mode === '迁移前阻塞' ? 500 : 1500,
    }) : undefined,
    download(cache) {
      fs.writeFileSync(join(cache, '新版安装包'), '2.0');
      if (mode === '下载') interrupt();
    },
    unpack(cache, candidate) {
      install(candidate, fs.readFileSync(join(cache, '新版安装包'), 'utf8'));
    },
  },
}).then(code => { process.exitCode = code; }).catch(error => { console.error(error); process.exitCode = 1; });
