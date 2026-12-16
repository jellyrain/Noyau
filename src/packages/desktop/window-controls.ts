import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopWindowControls } from './window';

if (process.isMainFrame && location.href.startsWith('noyau://product/')) {
  contextBridge.exposeInMainWorld('noyauWindow', {
    minimize: () => ipcRenderer.send('noyau:window', 'minimize'),
    maximize: () => ipcRenderer.send('noyau:window', 'maximize'),
    restore: () => ipcRenderer.send('noyau:window', 'restore'),
    close: () => ipcRenderer.send('noyau:window', 'close'),
  } satisfies DesktopWindowControls);
}
