import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';

interface Package {
  name?: string;
  version: string;
  main?: string;
  entry?: string;
  directory?: string;
  portable?: boolean;
  productName?: string;
  platform?: string;
  arch?: string;
  electronVersion?: string;
  nodeVersion?: string;
  type?: string;
  imports?: object;
  exports?: unknown;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

export const productVersion = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
export const platform: 'windows' | 'ubuntu' = process.platform === 'win32' ? 'windows' : 'ubuntu';

export function readPackage(directory: string): Package {
  return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
}

export function sha256(path: string) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(path, 'r');
  try {
    let size;
    while ((size = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, size));
    return hash.digest('hex');
  } finally { closeSync(fd); }
}
