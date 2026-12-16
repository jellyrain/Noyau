import { app, BrowserWindow, dialog, protocol } from 'electron';
import { DataDirectoryInUseError, MigrationRecoveryError, openProduct, type HostMigrationOptions, type HostProduct } from '@rain-noyau/core';

const pageUrl = 'noyau://product/';

export async function runDesktop(product: HostProduct, directory: string, options?: HostMigrationOptions<BrowserWindow>) {
  protocol.registerSchemesAsPrivileged([{
    scheme: 'noyau',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  }]);
  await app.whenReady();
  let session: ReturnType<typeof openProduct>;
  try {
    session = openProduct(product, directory, { ...options, upgrading: !!options?.confirmUpgrade });
  } catch (error) {
    if (!options?.upgradeId && (error instanceof DataDirectoryInUseError || error instanceof MigrationRecoveryError)) {
      await dialog.showMessageBox({ type: 'warning', message: error.message });
    }
    throw error;
  }
  let handling = false;
  let window: BrowserWindow | undefined;
  function onQuit(event: Electron.Event) {
    protocol.unhandle('noyau');
    handling = false;
    const draining = session.close();
    if (draining) {
      event.preventDefault();
      const waitForClose = (event: Electron.Event) => event.preventDefault();
      app.on('will-quit', waitForClose);
      draining.then(() => setImmediate(() => {
        app.off('will-quit', waitForClose);
        app.quit();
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
    app.once('will-quit', onQuit);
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
      app.off('will-quit', onQuit);
      app.off('window-all-closed', onWindowsClosed);
      if (handling) protocol.unhandle('noyau');
      if (window && !window.isDestroyed()) window.destroy();
    }
    throw error;
  }
}
