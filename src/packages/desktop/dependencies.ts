import { cpSync, readFileSync, realpathSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { basename, dirname, join } from 'node:path';

interface Package {
  name?: string;
  version: string;
  type?: string;
  imports?: object;
  exports?: unknown;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

export function readPackage(directory: string): Package {
  return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
}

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

export function copyDependencies(project: string, app: string) {
  const desktop = '@rain-noyau/desktop';
  const installed = readPackage(dependency(project, desktop)!);
  const pinned = readPackage(project).dependencies?.[desktop]?.replace(/^workspace:/, '');
  if (!pinned || pinned !== installed.version) throw new Error('请在 dependencies 中锁定实际使用的桌面框架版本');
  const root = new Map<string, string>();

  function copy(source: string, target: string, inherited: Map<string, string>) {
    const pkg = readPackage(source);
    const dependencies = { ...pkg.peerDependencies, ...pkg.dependencies, ...pkg.optionalDependencies };
    const visible = new Map(inherited);
    const children = [];
    for (const name of Object.keys(dependencies)) {
      if (name === 'electron') continue;
      const optional = Object.hasOwn(pkg.optionalDependencies ?? {}, name) || pkg.peerDependenciesMeta?.[name]?.optional;
      const directory = dependency(source, name, optional);
      if (!directory) continue;
      if (name.startsWith('@rain-noyau/') && readPackage(directory).version !== installed.version) {
        throw new Error(name + ' 与桌面框架版本不一致');
      }
      const existing = visible.get(name) ?? root.get(name);
      if (existing === directory) continue;
      const destination = join(existing ? target : app, 'node_modules', name);
      if (existing) visible.set(name, directory);
      else root.set(name, directory);
      cpSync(directory, destination, {
        recursive: true,
        filter: path => !['node_modules', '.git', '.env', '.npmrc'].includes(basename(path)) && !path.endsWith('.tsbuildinfo'),
      });
      children.push({ directory, destination, inherited: existing ? visible : new Map<string, string>() });
    }
    for (const child of children) copy(child.directory, child.destination, child.inherited);
  }

  copy(project, app, new Map());
  return { noyauVersion: installed.version, electronVersion: installed.peerDependencies?.electron };
}
