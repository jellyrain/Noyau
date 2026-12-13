import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync,
  realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { copyDependencies, dependency, readPackage } from './dependencies';

type Format = 'zip' | 'exe' | 'tar.gz';

interface DesktopPackageOptions {
  project: string;
  product: string;
  entry: string;
  files?: readonly string[];
  output: string;
  formats?: readonly Format[];
}

const windows = process.platform === 'win32';
const target = windows
  ? { platform: 'windows', suffix: '.exe', formats: ['zip', 'exe'], archive: 'payload.zip' } as const
  : { platform: 'ubuntu', suffix: '', formats: ['tar.gz'], archive: 'payload.tar.gz' } as const;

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

function writeJson(path: string, value: object) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

function sha256(path: string) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(path, 'r');
  try {
    let size;
    while ((size = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, size));
    return hash.digest('hex');
  } finally { closeSync(fd); }
}

function stage(options: DesktopPackageOptions, directory: string) {
  const { product, entry, files = [] } = options;
  const project = realpathSync(options.project);
  const { name = product, version, type, imports, exports } = readPackage(project);
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(version)) throw new Error('请在 package.json 中指定产品版本');
  const sources = [entry, ...files].map(file => {
    const path = relative(project, resolve(project, file));
    if (!path || isAbsolute(file) || isAbsolute(path) || path.split(sep).some(part => part === '..' || part === 'node_modules')) {
      throw new Error('请用相对路径指定产品目录中的入口或资源：' + file);
    }
    return path;
  });
  if (!statSync(join(project, entry)).isFile()) throw new Error('桌面入口须为文件');
  const dist = join(dependency(project, 'electron')!, 'dist');
  const executable = 'electron' + target.suffix;
  checkElectron(join(dist, executable));
  const bundle = join(directory, product);
  cpSync(dist, bundle, { recursive: true });
  const launcher = join(bundle, product + target.suffix);
  if (product !== 'electron' && existsSync(launcher)) throw new Error('产品标识与 Electron 运行文件重名：' + product);
  renameSync(join(bundle, executable), launcher);
  if (windows) renameSync(join(bundle, 'electron_wer.dll'), join(bundle, product + '_wer.dll'));
  rmSync(join(bundle, 'resources/default_app.asar'), { force: true });
  const app = join(bundle, 'resources/app');
  mkdirSync(app);
  for (const path of sources) {
    cpSync(join(project, path), join(app, path), {
      recursive: true,
      filter(source) {
        if (realpathSync(source) !== source || source === directory) throw new Error('产品资源不能包含链接或打包临时目录：' + source);
        return true;
      },
    });
  }
  writeJson(join(app, 'package.json'), { name, productName: product, version, type, imports, exports, main: entry });
  const { noyauVersion, electronVersion } = copyDependencies(project, app);
  if (readFileSync(join(dist, 'version'), 'utf8').trim() !== electronVersion) throw new Error('Electron 版本与桌面框架不匹配');
  return { product, version, noyauVersion };
}

function archiveProduct(content: string, product: string, payload: string) {
  if (windows) {
    execFileSync('tar', ['-acf', payload, '-C', content, product]);
    return;
  }
  const archive = join(dirname(payload), 'payload.tar');
  const sandbox = product + '/chrome-sandbox';
  const owner = ['--owner=0', '--group=0', '-C', content];
  // 只给 Electron 自带的沙箱助手保留 setuid，清除产品和依赖中的特殊权限。
  execFileSync('tar', ['-cf', archive, ...owner, '--mode=u-s,g-s,go-w', '--exclude=' + sandbox, product]);
  execFileSync('tar', ['-rf', archive, ...owner, '--mode=4755', sandbox]);
  execFileSync('gzip', [archive]);
}

function buildInstaller(directory: string, product: string, output: string) {
  const compiler = join(process.env.SystemRoot!, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  execFileSync(compiler, [
    '/nologo', '/target:winexe', '/platform:anycpu', '/codepage:65001',
    '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll',
    '/resource:payload.zip,' + product, '/out:' + output, join(__dirname, '../Installer.cs'),
  ], { cwd: directory, stdio: 'inherit' });
}

export function packDesktop(options: DesktopPackageOptions) {
  const supported: readonly Format[] = target.formats;
  const { product, formats = supported } = options;
  const { arch } = process;
  if (!['win32', 'linux'].includes(process.platform) || (arch !== 'x64' && arch !== 'arm64')) {
    throw new Error('桌面打包支持 Windows 和 Ubuntu 的 x64、ARM64');
  }
  if (typeof product !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(product)) throw new Error('无效的产品标识');
  if (!formats.length || formats.some(format => !supported.includes(format)) || formats.length !== new Set(formats).size) {
    throw new Error('请选择当前平台支持的桌面包格式，每种格式只能选择一次');
  }
  const output = resolve(options.output);
  if (existsSync(output)) throw new Error('输出目录已存在：' + output);
  mkdirSync(dirname(output), { recursive: true });
  const directory = mkdtempSync(join(dirname(output), '.noyau-pack-'));
  try {
    const content = join(directory, 'content');
    const meta = { ...stage(options, content), runtime: 'desktop', platform: target.platform, arch } as const;
    const payload = join(directory, target.archive);
    archiveProduct(content, product, payload);
    const artifacts = join(directory, 'artifacts');
    mkdirSync(artifacts);
    const manifest = formats.map(format => {
      const file = `${product}-${meta.version}-desktop-${meta.platform}-${meta.arch}.${format}`;
      const path = join(artifacts, file);
      if (format === 'exe') buildInstaller(directory, product, path);
      else cpSync(payload, path);
      return { ...meta, format, file, sha256: sha256(path) };
    });
    writeJson(join(artifacts, 'manifest.json'), manifest);
    renameSync(artifacts, output);
    return manifest;
  } finally { rmSync(directory, { recursive: true, force: true, maxRetries: 3 }); }
}
