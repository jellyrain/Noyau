import { createHash } from 'node:crypto';
import { closeSync, cpSync, lstatSync, openSync, readdirSync, readlinkSync, readSync, realpathSync, statfsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { inside } from './pages';

export function inspectFiles(root: string, names: string[], block = 1n) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(64 * 1024);
  let bytes = 0n;
  function visit(name: string) {
    const path = join(root, name);
    const info = lstatSync(path, { bigint: true });
    bytes += block;
    if (info.isDirectory()) {
      hash.update(JSON.stringify(['directory', name]));
      for (const child of readdirSync(path).sort()) visit(name + '/' + child);
    } else if (info.isFile()) {
      bytes += (info.size + block - 1n) / block * block;
      hash.update(JSON.stringify(['file', name, String(info.size)]));
      const fd = openSync(path, 'r');
      try {
        let count;
        while ((count = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, count));
      } finally { closeSync(fd); }
    } else if (info.isSymbolicLink()) {
      const link = readlinkSync(path);
      if (isAbsolute(link) || !inside(root, resolve(dirname(path), link)) || !inside(root, realpathSync.native(path))) {
        throw new Error('迁移保护点无法隔离链接：' + name);
      }
      hash.update(JSON.stringify(['link', name, link]));
    } else throw new Error('迁移保护点不支持该文件类型：' + name);
  }
  for (const name of names.sort()) visit(name);
  return { digest: hash.digest('hex'), bytes };
}

export function copyForMigration(directory: string, candidate: string, names: string[], additionalBytes: number) {
  const space = statfsSync(directory, { bigint: true });
  const original = inspectFiles(directory, names, space.bsize);
  if (original.bytes + BigInt(additionalBytes) > space.bavail * space.bsize) throw new Error('建立保护点并完成迁移的空间不足');
  for (const name of names) {
    cpSync(join(directory, name), join(candidate, name), { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
  }
  if (inspectFiles(candidate, readdirSync(candidate)).digest !== original.digest) throw new Error('迁移保护点内容校验失败');
  return original.digest;
}
