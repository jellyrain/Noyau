import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { platform, sha256 } from '@rain-noyau/core/dist/artifact';
import { buildPackages, copyProduct, writeJson, type PackageOptions } from '@rain-noyau/core/dist/pack';

export interface ServerPackageOptions extends PackageOptions {
  upgrade?: { directory: string };
}

function command(directory: string, name: 'serve' | 'update', upgrade: boolean) {
  const launcher = upgrade ? 'launcher.cjs' : 'app';
  const action = upgrade ? name + ' ' : '';
  if (platform === 'windows') {
    const select = name === 'update' ? '@if exist "%~dp0current\\node.exe" set "runtime=%~dp0current\\node.exe"\r\n' : '';
    // 在同一行调用末尾的空标签，让 cmd 在 Ctrl+C 后保留退出码并跳过终止批处理的询问。
    writeFileSync(join(directory, name + '.cmd'), '@setlocal\r\n@set "runtime=%~dp0node.exe"\r\n' + select +
      `@"%runtime%" "%~dp0${launcher}" ${action}%* & call :done\r\n:done\r\n`);
  } else {
    const select = name === 'update' ? '[ ! -f "$root/current/node" ] || runtime="$root/current/node"\n' : '';
    writeFileSync(join(directory, name), '#!/bin/sh\nroot=${0%/*}\nruntime="$root/node"\n' + select +
      `exec "$runtime" "$root/${launcher}" ${action}"$@"\n`, { mode: 0o755 });
  }
}

export function packServer(options: ServerPackageOptions) {
  const { variables } = process.config;
  if (process.versions.electron || ('node_shared' in variables && variables.node_shared)) {
    throw new Error('请使用可独立运行的 Node.js 官方发行版打包');
  }
  return buildPackages(options, (content, artifacts, arch) => {
    const { product, upgrade } = options;
    const directory = join(content, product);
    const app = join(directory, upgrade ? 'current' : '', 'app');
    mkdirSync(app, { recursive: true });
    const { appPackage, noyauVersion } = copyProduct(options, content, app, 'server');
    const windows = platform === 'windows';
    copyFileSync(process.execPath, join(directory, windows ? 'node.exe' : 'node'));
    if (upgrade) {
      if (!upgrade.directory || isAbsolute(upgrade.directory) || upgrade.directory.split(/[\\/]/).includes('..')) {
        throw new Error('请指定用户主目录下的相对资料目录');
      }
      writeJson(join(app, 'package.json'), {
        ...appPackage, main: 'node_modules/@rain-noyau/server/dist/program.js', entry: options.entry,
        directory: upgrade.directory, nodeVersion: process.versions.node, platform, arch,
      });
      writeJson(join(directory, 'server.json'), { product, directory: upgrade.directory });
      copyFileSync(join(__dirname, 'launcher.js'), join(directory, 'launcher.cjs'));
      for (const name of ['core', 'extension-contract']) {
        const path = join('node_modules/@rain-noyau', name);
        cpSync(join(app, path), join(directory, path), { recursive: true });
      }
      command(directory, 'update', true);
    } else {
      writeJson(join(app, 'package.json'), appPackage);
    }
    command(directory, 'serve', !!upgrade);
    const version = appPackage.version;
    const format = windows ? 'zip' : 'tar.gz';
    const file = `${product}-${version}-server-${platform}-${arch}.${format}`;
    const path = join(artifacts, file);
    const flags = windows ? ['-acf'] : ['--mode=u-s,g-s,go-w', '-czf'];
    execFileSync('tar', [...flags, relative(content, path), product], { cwd: content });
    return [{
      product, version, runtime: 'server', platform, arch, format, file,
      noyauVersion, nodeVersion: process.versions.node, sha256: sha256(path),
    } as const];
  });
}
