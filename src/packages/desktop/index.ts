import { app, BrowserWindow, dialog, protocol } from 'electron';
import { DataDirectoryInUseError, openProduct } from '@rain-noyau/core';
import type { ProductEntry } from '@rain-noyau/extension-contract';

const pageUrl = 'noyau://product/';

export async function runDesktop(product: ProductEntry, directory: string) {
  protocol.registerSchemesAsPrivileged([{
    scheme: 'noyau',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  }]);
  await app.whenReady();
  let session: ReturnType<typeof openProduct>;
  try {
    session = openProduct(product, directory);
  } catch (error) {
    if (error instanceof DataDirectoryInUseError) {
      await dialog.showMessageBox({ type: 'warning', message: error.message });
    }
    throw error;
  }
  protocol.handle('noyau', request => {
    if (!request.url.startsWith(pageUrl)) return new Response(null, { status: 404 });
    return session.handle(request);
  });
  app.once('will-quit', event => {
    protocol.unhandle('noyau');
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
  });
  app.on('window-all-closed', () => app.quit());

  const window = new BrowserWindow({
    width: 840,
    height: 680,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => {
    if (!event.url.startsWith(pageUrl)) event.preventDefault();
  });
  await window.loadURL(pageUrl);
  session.startBackground();
  return window;
}
