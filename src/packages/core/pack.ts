import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { findPackageJSON } from 'node:module';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { productVersion, readPackage } from './artifact';

export interface PackageOptions {
  project: string;
  product: string;
  entry: string;
  files?: readonly string[];
  output: string;
}

type Runtime = 'desktop' | 'server';

export function dependency(directory: string, name: string, optional = false) {
  if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name)) throw new Error('无效的依赖包名：' + name);
  try {
    const file = findPackageJSON(name, join(directory, 'package.json'));
    if (file) return dirname(realpathSync(file));
  } catch (error) {
    if (!optional || (error as NodeJS.ErrnoException).code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }
  if (!optional) throw new Error('找不到运行依赖：' + name);
}

function copyPackage(directory: string, destination: string) {
  const excluded = (name: string) => ['node_modules', '.git', '.env', '.npmrc'].includes(name) || name.endsWith('.tsbuildinfo');
  cpSync(directory, destination, {
    recursive: true,
    filter(path) {
      if (excluded(basename(path))) return false;
      if (!lstatSync(path).isSymbolicLink()) return true;
      if (process.platform === 'win32') throw new Error('Windows 发布包不能保留运行依赖内部的链接：' + path);
      const resolved = realpathSync(path);
      const target = relative(directory, resolved);
      if (!target || isAbsolute(target) || target.split(sep).some(part => part === '..' || excluded(part))) {
        throw new Error('运行依赖中的链接指向包外或未交付的文件：' + path);
      }
      // Node.js 按链接目标所在目录解析相对导入，展开为普通文件会改变解析结果。
      symlinkSync(relative(dirname(path), resolved), join(destination, relative(directory, path)));
      return false;
    },
  });
}

function copyDependencies(project: string, app: string, runtime: Runtime) {
  const host = '@rain-noyau/' + runtime;
  const installed = readPackage(dependency(project, host)!);
  const pinned = readPackage(project).dependencies?.[host]?.replace(/^workspace:/, '');
  if (!pinned || pinned !== installed.version) throw new Error('请在 dependencies 中锁定实际使用的框架版本：' + host);
  const root = new Map<string, string>();

  function copy(source: string, target: string, inherited: Map<string, string>) {
    const pkg = readPackage(source);
    const dependencies = { ...pkg.peerDependencies, ...pkg.dependencies, ...pkg.optionalDependencies };
    const visible = new Map(inherited);
    const children = [];
    for (const name of Object.keys(dependencies)) {
      if (name === 'electron' && runtime === 'desktop') continue;
      const optional = Object.hasOwn(pkg.optionalDependencies ?? {}, name) || pkg.peerDependenciesMeta?.[name]?.optional;
      const directory = dependency(source, name, optional);
      if (!directory) continue;
      if (name.startsWith('@rain-noyau/') && readPackage(directory).version !== installed.version) {
        throw new Error(name + ' 与运行端框架版本不一致');
      }
      const existing = visible.get(name) ?? root.get(name);
      if (existing === directory) continue;
      const destination = join(existing ? target : app, 'node_modules', name);
      if (existing) visible.set(name, directory);
      else root.set(name, directory);
      copyPackage(directory, destination);
      children.push({ directory, destination, inherited: existing ? visible : new Map<string, string>() });
    }
    for (const child of children) copy(child.directory, child.destination, child.inherited);
  }

  copy(project, app, new Map());
  return installed.version;
}

export function writeJson(path: string, value: object) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

export function copyProduct(options: PackageOptions, content: string, app: string, runtime: Runtime) {
  const { product, entry, files = [] } = options;
  const project = realpathSync(options.project);
  const { name = product, version, type, imports, exports } = readPackage(project);
  if (typeof version !== 'string' || !productVersion.test(version)) throw new Error('请在 package.json 中指定产品版本');
  for (const file of [entry, ...files]) {
    const path = relative(project, resolve(project, file));
    if (!path || isAbsolute(file) || isAbsolute(path) || path.split(sep).includes('..')) {
      throw new Error('请用相对路径指定产品目录中的入口或资源：' + file);
    }
    const source = join(project, path);
    if (file === entry && !statSync(source).isFile()) throw new Error('产品入口须为文件');
    cpSync(source, join(app, path), {
      recursive: true,
      filter(source) {
        if (relative(project, source).toLowerCase().split(sep).includes('node_modules')) {
          throw new Error('请在 dependencies 中声明运行依赖，产品资源不能包含 node_modules：' + source);
        }
        if (realpathSync(source) !== source || source === content) throw new Error('产品资源不能包含链接或打包临时目录：' + source);
        return true;
      },
    });
  }
  const appPackage = { name, productName: product, version, type, imports, exports, main: entry };
  const noyauVersion = copyDependencies(project, app, runtime);
  return { appPackage, noyauVersion };
}

export function buildPackages<T extends object>(
  options: PackageOptions, build: (content: string, artifacts: string, arch: 'x64' | 'arm64') => T[],
) {
  const { arch } = process;
  if (!['win32', 'linux'].includes(process.platform) || (arch !== 'x64' && arch !== 'arm64')) {
    throw new Error('打包支持 Windows 和 Ubuntu 的 x64、ARM64');
  }
  if (typeof options.product !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(options.product)) throw new Error('无效的产品标识');
  const output = resolve(options.output);
  if (existsSync(output)) throw new Error('输出目录已存在：' + output);
  mkdirSync(dirname(output), { recursive: true });
  const directory = mkdtempSync(join(dirname(output), '.noyau-pack-'));
  try {
    const artifacts = join(directory, 'artifacts');
    mkdirSync(artifacts);
    const manifest = build(join(directory, 'content'), artifacts, arch);
    writeJson(join(artifacts, 'manifest.json'), manifest);
    renameSync(artifacts, output);
    return manifest;
  } finally { rmSync(directory, { recursive: true, force: true, maxRetries: 3 }); }
}
