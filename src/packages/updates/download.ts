import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { UpdatesOptions, UpdateStatus } from './index';
import { request, type Release } from './source';

export class DownloadFailure extends Error {}

async function downloadRoot({ directory, programDirectory }: UpdatesOptions, data: string) {
  const program = dirname(await realpath(process.execPath));
  const roots = [data, basename(program) === 'current' ? dirname(program) : program];
  if (programDirectory) roots.push(await realpath(programDirectory));
  function check(path: string) {
    for (const root of roots) {
      const name = relative(root, path);
      if (!isAbsolute(name) && name !== '..' && !name.startsWith('..' + sep)) {
        throw new DownloadFailure('请在程序和资料目录外指定下载目录');
      }
    }
    return path;
  }
  const target = resolve(directory);
  let parent = target;
  while (true) {
    try {
      check(await realpath(parent));
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === dirname(parent)) throw error;
      parent = dirname(parent);
    }
  }
  await mkdir(target, { recursive: true, mode: 0o700 });
  return check(await realpath(target));
}

export async function downloadFile(options: UpdatesOptions, data: string, { item, url }: Release,
  progress: UpdateStatus, signal: AbortSignal) {
  const root = await downloadRoot(options, data);
  const folder = await mkdtemp(join(root, 'update-'));
  try {
    const hash = createHash('sha256');
    const file = await open(join(folder, item.file), 'wx', 0o600);
    try {
      const response = await request(url, signal);
      if (!response.body) throw new Error('空响应');
      const total = response.headers.get('content-length');
      if (total && !response.headers.has('content-encoding')) progress.total = Number(total);
      const reader = response.body.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          await file.writeFile(value);
          hash.update(value);
          progress.received! += value.byteLength;
        }
      } finally { await reader.cancel(); }
    } finally { await file.close(); }
    if (hash.digest('hex') !== item.sha256) throw new DownloadFailure('更新包 SHA-256 校验失败');
    const manifest = join(folder, 'manifest.json');
    await writeFile(manifest, JSON.stringify([item]), { flag: 'wx', mode: 0o600 });
    return { folder, manifest };
  } catch (error) {
    await rm(folder, { recursive: true, force: true, maxRetries: 3 });
    throw error;
  }
}
