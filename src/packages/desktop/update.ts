import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, sep } from 'node:path';
import type { HostProduct, ProductLauncher, UpgradeDeclaration } from '@rain-noyau/core';
import { fileName, platform, productVersion, readPackage, sha256, type DesktopTarget, type Format } from './artifact';

export interface DesktopUpdate {
  version: string;
  file: string;
  sha256: string;
}

export function checkUpdate(item: DesktopUpdate, target: DesktopTarget, current: string) {
  const { version, file } = item;
  if (typeof version !== 'string' || !productVersion.test(version) || version === current ||
      file !== fileName(target, version)) {
    throw new Error('更新包与产品、版本、平台、架构或格式不符');
  }
}

export function verifyFile(folder: string, item: DesktopUpdate) {
  if (sha256(join(folder, item.file)) !== item.sha256) throw new Error('更新包 SHA-256 校验失败');
}

export interface UpdateRequest {
  folder: string;
  item: DesktopUpdate;
}

export function loadProduct(program: string, directory: string, format: Format, update?: (folder: string, item: DesktopUpdate) => void) {
  const pkg = readPackage(program);
  if (!pkg.main) throw new Error('缺少桌面入口');
  const entry: HostProduct & { upgrade: UpgradeDeclaration } = require(join(program, pkg.main))(directory, { format, update });
  if (!entry.upgrade || entry.upgrade.version !== pkg.version) throw new Error('程序版本与升级声明不符');
  return entry;
}

function unpackProgram(file: string, stage: string, { product, format }: DesktopTarget, version: string) {
  if (format === 'exe') execFileSync(file, ['--extract', stage], { windowsHide: true });
  else execFileSync('tar', ['-xf', file, '-C', stage, product + '/resources/app'], { windowsHide: true });
  const root = join(stage, product, 'resources/app');
  const pkg = readPackage(root);
  const program = join(root, 'current');
  const next = readPackage(program);
  if (pkg.productName !== product || next.productName !== product || next.version !== version ||
      pkg.version !== version || pkg.electronVersion !== process.versions.electron ||
      pkg.platform !== platform || pkg.arch !== process.arch) {
    throw new Error('更新包中的程序与当前产品或运行时不匹配');
  }
  return program;
}

export function desktopUpdate({ folder, item }: UpdateRequest, target: DesktopTarget): ProductLauncher['update'] {
  let current: string;
  return {
    load(program, directory) {
      for (const path of Object.keys(require.cache)) {
        if (path.startsWith(program + sep)) delete require.cache[path];
      }
      const entry = loadProduct(program, directory, target.format);
      current = entry.upgrade.version;
      return entry;
    },
    download(cache) {
      checkUpdate(item, target, current);
      copyFileSync(join(folder, item.file), join(cache, item.file));
      verifyFile(cache, item);
    },
    unpack(cache, candidate) {
      const file = join(cache, item.file);
      const stage = mkdtempSync(join(cache, 'unpack-'));
      try {
        const program = unpackProgram(file, stage, target, item.version);
        for (const name of readdirSync(program)) renameSync(join(program, name), join(candidate, name));
      } finally { rmSync(stage, { recursive: true, force: true, maxRetries: 3 }); }
    },
  };
}
