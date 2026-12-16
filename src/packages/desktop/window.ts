import { join } from 'node:path';
import { BrowserWindow, type NativeImage } from 'electron';

export interface DesktopWindow {
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  frame?: boolean;
  titleBarStyle?: 'default' | 'hidden';
  backgroundColor?: string;
  icon?: string | NativeImage;
  controls?: boolean;
}

export interface DesktopWindowControls {
  minimize(): void;
  maximize(): void;
  restore(): void;
  close(): void;
}

export const pageUrl = 'noyau://product/';

export function showProductWindow(window: BrowserWindow) {
  if (window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

export function createProductWindow(options: DesktopWindow = {}) {
  const {
    width = 840, height = 680, minWidth = 0, minHeight = 0, frame = true, titleBarStyle = 'default',
    backgroundColor = '#FFFFFF', icon,
  } = options;
  const controls = options.controls === true;
  const window = new BrowserWindow({
    width, height, minWidth, minHeight, frame, titleBarStyle, backgroundColor,
    ...(icon !== undefined && { icon }),
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      ...(controls && { preload: join(__dirname, 'window-controls.js') }),
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => {
    if (!event.url.startsWith(pageUrl)) event.preventDefault();
  });
  if (controls) {
    window.webContents.ipc.on('noyau:window', (event, command: unknown) => {
      const frame = event.senderFrame;
      if (!frame || frame !== window.webContents.mainFrame || !frame.url.startsWith(pageUrl)) return;
      switch (command) {
        case 'minimize': window.minimize(); break;
        case 'maximize': window.maximize(); break;
        case 'restore':
          if (window.isMinimized()) {
            window.restore();
            if (window.isMinimized()) window.show();
          } else if (window.isMaximized()) window.unmaximize();
          break;
        case 'close': window.close(); break;
      }
    });
  }
  return window;
}
