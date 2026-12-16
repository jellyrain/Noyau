import {
  cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { app, dialog } from 'electron';
import { bindProductDirectory, DataDirectoryInUseError } from '@rain-noyau/core';
import { portable, preparePortable } from './portable';
import { wakeDesktop } from './tray';
import { runDesktop } from './index';
import { readPackage } from './artifact';
import { checkUpdate, installUpdate, loadProduct, verifyFile, type InstallUpdate } from './update';

function installForUser(installation: string) {
  if (existsSync(installation)) return;
  const parent = dirname(installation);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, '.install-'));
  try {
    const source = dirname(process.execPath);
    const current = join(staging, 'current');
    const sandbox = join(source, 'chrome-sandbox');
    cpSync(source, current, { recursive: true, filter: path => path !== sandbox });
    renameSync(staging, installation);
  } finally { rmSync(staging, { recursive: true, force: true }); }
}

async function main() {
  const program = dirname(process.execPath);
  const pkg = readPackage(app.getAppPath());
  if (!pkg.productName || !pkg.directory || pkg.electronVersion !== process.versions.electron) {
    throw new Error('桌面入口或实际 Electron 版本与发布包不符');
  }
  const location = app.commandLine.getSwitchValue('noyau-installation');
  const request = app.commandLine.getSwitchValue('noyau-request');
  if (!location || !request || dirname(request) !== resolve(location) || !/^\.noyau-[a-f0-9]+$/.test(basename(request))) {
    throw new Error('请从原入口启动');
  }
  const installation = resolve(location);
  const linux = process.platform === 'linux';
  if (linux && !pkg.portable) installForUser(installation);
  const format = linux ? 'tar.gz' : existsSync(join(installation, '.noyau-installed')) ? 'exe' : 'zip';
  const target = { product: pkg.productName, format, portable: pkg.portable } as const;
  const selected = app.commandLine.getSwitchValue('noyau-directory');
  const inspect = app.commandLine.hasSwitch('noyau-inspect');
  const worker = app.commandLine.hasSwitch('noyau-worker');
  const dataDirectory = pkg.portable
    ? preparePortable(installation, inspect ? 'inspection' : worker ? 'updater' : 'browser')
    : app.commandLine.getSwitchValue('data-dir') || join(homedir(), pkg.directory);
  if (pkg.portable && selected && realpathSync.native(selected) !== dataDirectory) throw new Error('请打开配套的便携资料目录');
  if (inspect || worker) {
    app.commandLine.removeSwitch('remote-debugging-port');
    if (!pkg.portable) app.setPath('userData', join(app.getPath('userData'), inspect ? 'inspection' : 'updater'));
    if (inspect) {
      const product = loadProduct(program, selected, format);
      const info = { dataVersion: product.migration?.version ?? 1, timeoutMs: product.upgrade.timeoutMs };
      process.send!({ info }, undefined, undefined, error => app.exit(error ? 1 : 0));
    } else {
      const code = await installUpdate({ installation, request, target, dataDirectory, declaredDirectory: pkg.directory });
      app.exit(code);
    }
    return;
  }
  let directory: string;
  try {
    directory = selected ? realpathSync.native(selected) :
      bindProductDirectory(installation, dataDirectory, { portable: pkg.portable });
  } catch (error) {
    // 升级入口在新版退出前仍持有安装锁。此时仅可通知已有窗口，不能启动另一个宿主。
    if (!selected && error instanceof DataDirectoryInUseError && wakeDesktop(dataDirectory)) process.exit(0);
    throw error;
  }
  let updating = false;
  const update: InstallUpdate = (folder, item, when = 'now') => {
    if (when !== 'now' && when !== 'onExit') throw new Error('无效的安装时机');
    if (updating) throw new Error('正在升级');
    checkUpdate(item, target, pkg.version);
    verifyFile(folder, item);
    writeFileSync(request, JSON.stringify({ folder: resolve(folder), item }), { flag: 'wx', mode: 0o600 });
    updating = true;
    if (when === 'now') setImmediate(() => app.quit());
  };
  await runDesktop(loadProduct(program, directory, format, update), directory, {
    portable: pkg.portable && !selected ? portable : undefined,
    upgradeId: app.commandLine.getSwitchValue('noyau-upgrade'),
  });
}

main().catch(async error => {
  console.error(error);
  if (app.commandLine.getSwitchValue('noyau-upgrade') || app.commandLine.hasSwitch('noyau-inspect')) return app.exit(1);
  await app.whenReady();
  await dialog.showMessageBox({ type: 'error', message: String(error) });
  app.exit(1);
});
