import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { platform, sha256 } from '@rain-noyau/core/dist/artifact';
import { buildPackages, copyProduct, writeJson, type PackageOptions } from '@rain-noyau/core/dist/pack';

export function packServer(options: PackageOptions) {
  const { variables } = process.config;
  if (process.versions.electron || ('node_shared' in variables && variables.node_shared)) {
    throw new Error('请使用可独立运行的 Node.js 官方发行版打包');
  }
  return buildPackages(options, (content, artifacts, arch) => {
    const { product } = options;
    const directory = join(content, product);
    const app = join(directory, 'app');
    mkdirSync(app, { recursive: true });
    const { appPackage, noyauVersion } = copyProduct(options, content, app, 'server');
    writeJson(join(app, 'package.json'), appPackage);
    const windows = platform === 'windows';
    copyFileSync(process.execPath, join(directory, windows ? 'node.exe' : 'node'));
    if (windows) {
      // 在同一行调用末尾的空标签，让 cmd 在 Ctrl+C 后保留退出码并跳过终止批处理的询问。
      writeFileSync(join(directory, 'serve.cmd'), '@"%~dp0node.exe" "%~dp0app" %* & call :done\r\n:done\r\n');
    } else {
      writeFileSync(join(directory, 'serve'), '#!/bin/sh\nexec "${0%/*}/node" "${0%/*}/app" "$@"\n', { mode: 0o755 });
    }
    const version = appPackage.version;
    const format = windows ? 'zip' : 'tar.gz';
    const file = `${product}-${version}-server-${platform}-${arch}.${format}`;
    const path = join(artifacts, file);
    const flags = windows ? ['-acf'] : ['--mode=u-s,g-s,go-w', '-czf'];
    execFileSync('tar', [...flags, path, '-C', content, product]);
    return [{
      product, version, runtime: 'server', platform, arch, format, file,
      noyauVersion, nodeVersion: process.versions.node, sha256: sha256(path),
    } as const];
  });
}
