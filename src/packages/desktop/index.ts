import { app, BrowserWindow, dialog, protocol } from 'electron';
import { DataDirectoryInUseError, MigrationRecoveryError, openProduct, type HostMigrationOptions, type HostProduct } from '@rain-noyau/core';
import { attachTray, claimDesktop, type DesktopTray } from './tray';

export type { DesktopTray } from './tray';

export interface DesktopProduct extends HostProduct {
  tray?: DesktopTray;
}

const pageUrl = 'noyau://product/';

export async function runDesktop(product: DesktopProduct, directory: string, options?: HostMigrationOptions<BrowserWindow>) {
  if (product.tray) directory = claimDesktop(directory, !!(options?.upgradeId || options?.confirmUpgrade));
  protocol.registerSchemesAsPrivileged([{
    scheme: 'noyau',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  }]);
  await app.whenReady();
  let session: ReturnType<typeof openProduct>;
  try {
    session = openProduct(product, directory, { ...options, upgrading: !!options?.confirmUpgrade });
  } catch (error) {
    if (product.tray) app.releaseSingleInstanceLock();
    if (!options?.upgradeId && (error instanceof DataDirectoryInUseError || error instanceof MigrationRecoveryError)) {
      await dialog.showMessageBox({ type: 'warning', message: error.message });
    }
    throw error;
  }
  let handling = false;
  let window: BrowserWindow | undefined;
  let removeTray: (() => void) | undefined;
  function onQuit() {
    removeTray?.();
    protocol.unhandle('noyau');
    handling = false;
    const draining = session.close();
    if (draining) {
      let waiting = false;
      const waitForClose = (event: Electron.Event) => {
        waiting = true;
        event.preventDefault();
      };
      app.on('will-quit', waitForClose);
      draining.then(() => setImmediate(() => {
        app.off('will-quit', waitForClose);
        if (waiting) app.quit();
      }), error => {
        console.error(error);
        app.exit(1);
      });
    }
  }
  const onWindowsClosed = () => app.quit();
  try {
    if (session.migrationFailure) await dialog.showMessageBox({ type: 'warning', message: session.migrationFailure });
    protocol.handle('noyau', request => {
      if (!request.url.startsWith(pageUrl)) return new Response(null, { status: 404 });
      return session.handle(request, 'local');
    });
    handling = true;
    app.once('before-quit', onQuit);
    app.on('window-all-closed', onWindowsClosed);
    window = new BrowserWindow({
      width: 840,
      height: 680,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => {
      if (!event.url.startsWith(pageUrl)) event.preventDefault();
    });
    if (product.tray) removeTray = attachTray(window, product.tray);
    await window.loadURL(pageUrl);
    const mainWindow = window;
    await session.startHost({
      report(message) { void dialog.showMessageBox({ type: 'warning', message }); },
      confirmUpgrade: () => options?.confirmUpgrade?.(mainWindow),
      active: () => !mainWindow.isDestroyed(),
      read: (path, body) => mainWindow.webContents.executeJavaScript(`
        fetch(${JSON.stringify(path)}, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(body)}
        }).then(async response => {
          if (!response.ok) throw new Error('主窗口读回失败：' + response.status)
          return (await response.json()).data
        })
      `),
    });
    return window;
  } catch (error) {
    try { await session.close(error); } finally {
      removeTray?.();
      if (product.tray) app.releaseSingleInstanceLock();
      app.off('before-quit', onQuit);
      app.off('window-all-closed', onWindowsClosed);
      if (handling) protocol.unhandle('noyau');
      if (window && !window.isDestroyed()) window.destroy();
    }
    throw error;
  }
}
