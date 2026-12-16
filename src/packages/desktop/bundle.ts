import { execFileSync } from 'node:child_process';
import {
  closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { buildPackages, copyProduct, writeJson, type PackageOptions } from '@rain-noyau/core/dist/pack';
import { fileName, platform, sha256, type Format } from './artifact';

export interface DesktopPackageOptions extends PackageOptions {
  formats?: readonly Format[];
  installDrives?: readonly string[];
  upgrade?: { directory: string; portable?: false } | { portable: true; directory?: never };
}

const windows = process.platform === 'win32';
const target = windows
  ? { suffix: '.exe', formats: ['zip', 'exe'], archive: 'payload.zip' } as const
  : { suffix: '', formats: ['tar.gz'], archive: 'payload.tar.gz' } as const;

function checkElectron(executable: string) {
  const fd = openSync(executable, 'r');
  try {
    const header = Buffer.alloc(64);
    readSync(fd, header, 0, header.length, 0);
    if (windows) {
      const pe = header.readUInt32LE(60);
      readSync(fd, header, 0, 6, pe);
      if (header.readUInt32LE(0) === 0x4550 && header.readUInt16LE(4) === (process.arch === 'x64' ? 0x8664 : 0xaa64)) return;
    } else if (header.readUInt32BE() === 0x7f454c46 && header.readUInt16LE(18) === (process.arch === 'x64' ? 62 : 183)) return;
    throw new Error('Electron 与当前平台或架构不匹配');
  } finally { closeSync(fd); }
}

interface ElectronRuntime {
  dist: string;
  version: string;
}

function stage(options: DesktopPackageOptions, directory: string, runtime: ElectronRuntime) {
  const { product, entry } = options;
  const { dist, version: electronVersion } = runtime;
  if (readFileSync(join(dist, 'version'), 'utf8').trim() !== electronVersion) throw new Error('Electron 版本与桌面框架不匹配');
  const executable = 'electron' + target.suffix;
  checkElectron(join(dist, executable));
  const root = join(directory, product);
  const portable = options.upgrade?.portable;
  const installation = portable ? join(root, 'program') : root;
  if (portable) {
    mkdirSync(join(root, 'data'), { recursive: true });
    mkdirSync(join(root, 'runtime'));
  }
  const bundle = options.upgrade ? join(installation, 'current') : installation;
  cpSync(dist, bundle, { recursive: true });
  if (portable && !windows) renameSync(join(bundle, 'chrome-sandbox'), join(installation, 'chrome-sandbox'));
  const launcher = join(bundle, product + target.suffix);
  if (product !== 'electron' && existsSync(launcher)) throw new Error('产品标识与 Electron 运行文件重名：' + product);
  renameSync(join(bundle, executable), launcher);
  const reporter = join(bundle, 'electron_wer.dll');
  if (windows && existsSync(reporter)) renameSync(reporter, join(bundle, product + '_wer.dll'));
  rmSync(join(bundle, 'resources/default_app.asar'), { force: true });
  const app = join(bundle, 'resources/app');
  mkdirSync(app, { recursive: true });
  const { appPackage, noyauVersion } = copyProduct(options, directory, app, 'desktop');
  if (options.upgrade) {
    const directory = options.upgrade.portable ? 'data' : options.upgrade.directory;
    if (!directory || isAbsolute(directory) || directory.split(/[\\/]/).includes('..')) {
      throw new Error('请指定用户主目录下的相对资料目录');
    }
    writeJson(join(app, 'package.json'), {
      ...appPackage, main: 'node_modules/@rain-noyau/desktop/dist/launcher.js', entry, electronVersion, directory, portable, platform, arch: process.arch,
    });
    buildLauncher(installation, product, portable);
  } else writeJson(join(app, 'package.json'), appPackage);
  return { product, version: appPackage.version, noyauVersion, electronVersion };
}

function archiveProduct(content: string, product: string, payload: string, upgrade: DesktopPackageOptions['upgrade']) {
  if (windows) {
    execFileSync('tar', ['-acf', relative(content, payload), product], { cwd: content });
    return;
  }
  const archive = join(dirname(payload), 'payload.tar');
  const sandbox = product + (upgrade?.portable ? '/program' : upgrade ? '/current' : '') + '/chrome-sandbox';
  const owner = ['--owner=0', '--group=0', '-C', content];
  // 只给 Electron 自带的沙箱助手保留 setuid，清除产品和依赖中的特殊权限。
  execFileSync('tar', ['-cf', archive, ...owner, '--mode=u-s,g-s,go-w', '--exclude=' + sandbox, product]);
  execFileSync('tar', ['-rf', archive, ...owner, '--mode=4755', sandbox]);
  execFileSync('gzip', [archive]);
}

function compileWindows(directory: string, output: string, source: string, options: string[] = []) {
  const compiler = join(process.env.SystemRoot!, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  execFileSync(compiler, [
    '/nologo', '/target:winexe', '/platform:anycpu', '/codepage:65001',
    ...options, '/out:' + output, join(__dirname, '..', source),
  ], { cwd: directory, stdio: 'inherit' });
}

function buildLauncher(installation: string, product: string, portable = false) {
  const output = join(installation, product + target.suffix);
  if (windows) compileWindows(installation, output, 'Launcher.cs');
  else execFileSync('cc', ['-O2', ...(portable ? ['-DPORTABLE'] : []), join(__dirname, '../launcher.c'), '-o', output]);
}

export function bundleDesktop(options: DesktopPackageOptions, runtime: ElectronRuntime) {
  const supported: readonly Format[] = target.formats;
  const { product, upgrade, installDrives } = options;
  const formats = options.formats ?? (windows && upgrade?.portable ? ['zip'] as const : supported);
  if (upgrade?.portable && (upgrade.directory !== undefined || formats.some(format => format === 'exe'))) {
    throw new Error('便携目录仅支持压缩包，不能同时指定固定资料目录');
  }
  if (!formats.length || formats.some(format => !supported.includes(format)) || formats.length !== new Set(formats).size) {
    throw new Error('请选择当前平台支持的桌面包格式，每种格式只能选择一次');
  }
  if (formats.some(format => format === 'exe') && installDrives !== undefined &&
      (!Array.isArray(installDrives) || !installDrives.length || installDrives.some(drive => typeof drive !== 'string' || !/^[a-zA-Z]$/.test(drive)))) {
    throw new Error('请使用单个英文字母指定每个安装盘符');
  }
  return buildPackages(options, (content, artifacts, arch) => {
    const directory = dirname(content);
    const meta = { ...stage(options, content, runtime), runtime: 'desktop', platform, arch } as const;
    const payload = join(directory, target.archive);
    archiveProduct(content, product, payload, upgrade);
    return formats.map(format => {
      const file = fileName({ product, format }, meta.version);
      const path = join(artifacts, file);
      if (format === 'exe') {
        writeJson(join(directory, 'installer.json'), {
          product, directory: upgrade?.directory, drives: installDrives?.map(drive => drive.toUpperCase() + ':'),
        });
        compileWindows(directory, path, 'Installer.cs', [
          '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll',
          '/reference:System.Web.Extensions.dll', '/resource:payload.zip', '/resource:installer.json',
        ]);
      } else cpSync(payload, path);
      return { ...meta, format, file, sha256: sha256(path) };
    });
  });
}
