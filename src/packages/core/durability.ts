import { closeSync, fsyncSync, lstatSync, openSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const windows = process.platform === 'win32';

function flush(path: string) {
  const fd = openSync(path, windows ? 'r+' : 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function syncDirectories(...directories: string[]) {
  // Windows 的文件刷新要求可写句柄，Node 无法以此模式打开目录。
  if (!windows) for (const directory of directories) flush(directory);
}

export function syncTree(directory: string) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    const file = lstatSync(path);
    if (file.isDirectory()) syncTree(path);
    else if (file.isFile() && (!windows || (file.mode & 0o200))) flush(path);
  }
  syncDirectories(directory);
}
