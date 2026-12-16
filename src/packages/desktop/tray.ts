import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { app, Menu, Tray, type BrowserWindow, type NativeImage } from 'electron';
import { showProductWindow } from './window';

export interface DesktopTray {
  icon: string | NativeImage;
  tooltip?: string;
  menu?(actions: { show(): void; quit(): void }): Menu;
}

function desktopProfile(directory: string) {
  const key = createHash('sha256').update(directory).digest('hex');
  return join(app.getPath('userData'), 'profiles', key);
}

export function wakeDesktop(directory: string) {
  if (!existsSync(directory)) return false;
  const runtime = desktopProfile(realpathSync.native(directory));
  if (!existsSync(runtime)) return false;
  app.setPath('userData', runtime);
  if (!app.requestSingleInstanceLock()) return true;
  app.releaseSingleInstanceLock();
  return false;
}

export function claimDesktop(directory: string, upgrading: boolean) {
  if (!upgrading) mkdirSync(directory, { recursive: true });
  const actual = realpathSync.native(directory);
  const runtime = desktopProfile(actual);
  mkdirSync(runtime, { recursive: true });
  app.setPath('userData', runtime);
  if (!app.requestSingleInstanceLock()) {
    if (upgrading) throw new Error('无法在运行中的桌面 App 上升级');
    process.exit(0);
  }
  return actual;
}

export function attachTray(window: BrowserWindow, options: DesktopTray) {
  const show = () => showProductWindow(window);
  const quit = () => app.quit();
  const menu = options.menu?.({ show, quit }) ?? Menu.buildFromTemplate([
    { label: '打开', click: show },
    { label: '退出', click: quit },
  ]);
  const tray = new Tray(options.icon);
  tray.setToolTip(options.tooltip ?? app.name);
  tray.setContextMenu(menu);
  tray.on('click', show);

  function hide(event: Electron.Event) {
    event.preventDefault();
    window.hide();
  }
  window.on('close', hide);
  app.on('second-instance', show);
  return () => {
    app.off('second-instance', show);
    window.off('close', hide);
    tray.destroy();
  };
}
