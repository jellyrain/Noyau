import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';

export type Format = 'zip' | 'exe' | 'tar.gz';
export interface DesktopTarget {
  product: string;
  format: Format;
}

interface Package {
  name?: string;
  version: string;
  main?: string;
  entry?: string;
  directory?: string;
  productName?: string;
  platform?: string;
  arch?: string;
  electronVersion?: string;
  type?: string;
  imports?: object;
  exports?: unknown;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

export const productVersion = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
export const platform = process.platform === 'win32' ? 'windows' : 'ubuntu';

export function fileName({ product, format }: DesktopTarget, version: string) {
  return `${product}-${version}-desktop-${platform}-${process.arch}.${format}`;
}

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
