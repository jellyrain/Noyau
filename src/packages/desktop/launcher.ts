import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { app, dialog } from 'electron';
import { launchProduct } from '@rain-noyau/core';
import { checkUpdate, desktopUpdate, loadProduct, verifyFile, type UpdateRequest } from './update';

const meta = require('./package.json');
const root = realpathSync.native(__dirname);
const format = process.platform === 'linux' ? 'tar.gz' : existsSync(join(root, '../../.noyau-installed')) ? 'exe' : 'zip';
const target = { product: meta.productName, format } as const;
const directory = app.commandLine.getSwitchValue('data-dir') || join(homedir(), meta.directory);

function installationPath() {
  if (process.platform === 'win32') return root;
  const key = createHash('sha256').update(root).digest('hex');
  return join(app.getPath('userData'), 'installations', key);
}

function installForUser(installation: string) {
  if (existsSync(installation)) return;
  const parent = join(installation, '..');
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, '.install-'));
  try {
    cpSync(join(root, 'current'), join(staging, 'current'), { recursive: true });
    renameSync(staging, installation);
  } finally { rmSync(staging, { recursive: true, force: true }); }
}

async function main() {
  const installation = installationPath();
  if (app.commandLine.hasSwitch('noyau-host')) {
    if (!process.connected) throw new Error('请从原入口启动');
    const program = join(installation, 'current');
    const load = createRequire(join(program, 'package.json'));
    const { runDesktop } = load('@rain-noyau/desktop') as typeof import('./index');
    let updating = false;
    const product = loadProduct(program, realpathSync.native(directory), format, (folder, item) => {
      if (updating) throw new Error('正在升级');
      checkUpdate(item, target, product.upgrade.version);
      verifyFile(folder, item);
      updating = true;
      process.send!({ update: { folder, item } }, undefined, undefined, error => {
        if (error) {
          updating = false;
          dialog.showErrorBox('升级失败', error.message);
        } else app.quit();
      });
    });
    await runDesktop(product, directory, { upgradeId: app.commandLine.getSwitchValue('noyau-upgrade') });
    return;
  }
  installForUser(installation);
  const args = process.argv.slice(1).filter(arg => !arg.startsWith('--inspect') && !arg.startsWith('--noyau-upgrade'));
  app.commandLine.removeSwitch('remote-debugging-port');
  app.setPath('userData', join(app.getPath('userData'), 'launcher'));
  const code = await launchProduct({
    installation, directory,
    command: (_program, _directory, id) => [process.execPath, ...args, '--noyau-host', '--noyau-upgrade=' + (id ?? '')],
    updateOnExit: request => desktopUpdate(request as UpdateRequest, target),
  });
  app.exit(code);
}

main().catch(async error => {
  console.error(error);
  if (app.commandLine.getSwitchValue('noyau-upgrade')) return app.exit(1);
  await app.whenReady();
  await dialog.showMessageBox({ type: 'error', message: String(error) });
  app.exit(1);
});
