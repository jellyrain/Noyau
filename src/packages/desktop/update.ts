import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { launchProduct, type CandidateInfo, type ProductLauncher, type UpgradeDeclaration } from '@rain-noyau/core';
import type { DesktopProduct } from './index';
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

interface UpdateRequest {
  folder: string;
  item: DesktopUpdate;
}

function executable(program: string, target: DesktopTarget) {
  return join(program, target.product + (platform === 'windows' ? '.exe' : ''));
}

export type InstallUpdate = (folder: string, item: DesktopUpdate, when?: 'now' | 'onExit') => void;

export function loadProduct(program: string, directory: string, format: Format, update?: InstallUpdate) {
  const app = join(program, 'resources/app');
  const pkg = readPackage(app);
  if (!pkg.entry || pkg.electronVersion !== process.versions.electron) throw new Error('缺少桌面入口');
  const entry: DesktopProduct & { upgrade: UpgradeDeclaration } = require(join(app, pkg.entry))(directory, { format, update });
  if (!entry.upgrade || entry.upgrade.version !== pkg.version) throw new Error('程序版本与升级声明不符');
  return entry;
}

function unpackProgram(file: string, stage: string, { product, format, portable }: DesktopTarget, version: string, directory: string) {
  const root = portable ? product + '/program' : product;
  if (format === 'exe') execFileSync(file, ['--extract', stage], { windowsHide: true });
  else execFileSync('tar', ['-xf', relative(stage, file), root + '/current'], { cwd: stage, windowsHide: true });
  const program = join(stage, root, 'current');
  const pkg = readPackage(join(program, 'resources/app'));
  if (pkg.productName !== product || pkg.version !== version || !pkg.electronVersion ||
      pkg.electronVersion !== readFileSync(join(program, 'version'), 'utf8').trim() ||
      !!pkg.portable !== !!portable || pkg.directory !== directory || pkg.platform !== platform || pkg.arch !== process.arch) {
    throw new Error('更新包中的程序与产品、平台或运行时不匹配');
  }
  return program;
}

const startupTimeoutMs = 30000;

function inspect(file: string, args: string[]) {
  return new Promise<CandidateInfo>((resolve, reject) => {
    const child = spawn(file, args, {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'], timeout: startupTimeoutMs, killSignal: 'SIGKILL',
    });
    let info: CandidateInfo | undefined;
    child.on('message', (message: { info?: CandidateInfo }) => { if (message.info) info = message.info; });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0 && info) resolve({ ...info, startupTimeoutMs });
      else {
        const reason = child.killed ? '启动超时' : signal ?? (code ? '退出码 ' + code : '未收到声明');
        reject(new Error('无法使用配套的 Electron 读取产品升级声明：' + reason));
      }
    });
  });
}

interface UpdateOptions {
  installation: string;
  request: string;
  target: DesktopTarget;
  dataDirectory: string;
  declaredDirectory: string;
}

export function installUpdate(options: UpdateOptions) {
  const { installation, request, target, dataDirectory } = options;
  const update: UpdateRequest = JSON.parse(readFileSync(request, 'utf8'));
  rmSync(request);
  const args = process.argv.slice(1).filter(arg => !arg.startsWith('--noyau-'));
  args.push('--noyau-installation=' + installation, '--noyau-request=' + request);
  return launchProduct({
    installation, directory: dataDirectory, portable: target.portable,
    command: (program, directory, id) => [
      executable(program, target), ...args, '--noyau-directory=' + directory, '--noyau-upgrade=' + (id ?? ''),
    ],
    update: desktopUpdate(update, options, args),
  });
}

function desktopUpdate({ folder, item }: UpdateRequest, options: UpdateOptions, args: string[]): ProductLauncher['update'] {
  const { target, declaredDirectory } = options;
  let current: string;
  return {
    load(_program, data) {
      const product = loadProduct(dirname(process.execPath), data, target.format);
      current = product.upgrade.version;
      return product;
    },
    inspect(program, data) {
      return inspect(executable(program, target), [
        ...args.filter(arg => !arg.startsWith('--remote-debugging-')), '--noyau-inspect', '--noyau-directory=' + data,
      ]);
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
        const program = unpackProgram(file, stage, target, item.version, declaredDirectory);
        for (const name of readdirSync(program)) {
          if (platform === 'ubuntu' && name === 'chrome-sandbox') continue;
          renameSync(join(program, name), join(candidate, name));
        }
      } finally { rmSync(stage, { recursive: true, force: true, maxRetries: 3 }); }
    },
  };
}
