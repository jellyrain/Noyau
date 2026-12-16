const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { once } = require('node:events');
const { join } = require('node:path');
const { app, nativeImage } = require('electron');
const { runDesktop } = require('../../src/packages/desktop');
const { request } = require('./task-host.cjs');
const { trayProduct } = require('./tray-product.cjs');

async function main() {
  const [directory, page, mode] = process.argv.slice(-3);
  app.setPath('userData', join(page, '..', 'runtime'));
  const product = trayProduct(page);
  if (mode !== 'default') {
    product.window = {
      width: 760, height: 540, minWidth: 480, minHeight: 320,
      controls: mode !== 'appearance',
      ...(mode === 'appearance' ? { frame: false } : { titleBarStyle: 'hidden' }),
      backgroundColor: '#253648',
      icon: nativeImage.createFromBitmap(Buffer.alloc(32 * 32 * 4, Buffer.from([79, 171, 53, 255])), { width: 32, height: 32 }),
    };
  }
  if (mode === 'foreign') product.window.webPreferences = { nodeIntegration: true, contextIsolation: false, sandbox: false };
  if (mode === 'tray') product.tray = { icon: product.window.icon };
  const window = await runDesktop(product, directory);
  const evaluate = code => window.webContents.executeJavaScript(code);
  const notes = await evaluate(`(${request})(['notes','list'])`);
  const result = {
    size: window.getSize(), minimum: window.getMinimumSize(), content: window.getContentSize(),
    background: window.getBackgroundColor(), text: notes[0].text,
    controls: await evaluate('typeof window.noyauWindow'),
    viewport: await evaluate('[innerWidth, innerHeight]'),
  };
  if (mode === 'appearance' && process.platform === 'win32') {
    const handle = window.getNativeWindowHandle().readBigUInt64LE().toString();
    const { stdout } = await promisify(execFile)('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-File', join(__dirname, 'window-icon.ps1'), handle,
    ], { windowsHide: true });
    result.icon = stdout.trim();
  }
  if (mode === 'foreign') {
    result.globals = await evaluate('[typeof require, typeof process, typeof window.noyauWindow.send]');
    result.nested = await evaluate(`new Promise(resolve => {
      const frame = document.createElement('iframe');
      frame.onload = () => resolve(typeof frame.contentWindow.noyauWindow);
      document.body.append(frame);
    })`);
    await window.loadURL('data:text/html,<p>outside</p>');
    result.external = await evaluate('typeof window.noyauWindow');
    window.close();
  } else if (result.controls === 'object') {
    async function click(button, event) {
      const changed = once(window, event, { signal: AbortSignal.timeout(3000) });
      await evaluate(`setTimeout(() => document.getElementById('${button}').click(), 0)`);
      await changed;
    }
    if (process.platform === 'win32') {
      await click('minimize', 'minimize');
      result.minimized = window.isMinimized();
      await click('restore', 'restore');
      await click('maximize', 'maximize');
      result.maximized = window.isMaximized();
      await click('restore', 'unmaximize');
      result.restored = window.getSize();
    }
    await click('close', product.tray ? 'hide' : 'closed');
    result.closed = window.isDestroyed();
    result.visible = !result.closed && window.isVisible();
  } else window.close();
  console.log(JSON.stringify(result));
  if (!window.isDestroyed()) app.quit();
}

main().catch(error => { console.error(error); app.exit(1); });
