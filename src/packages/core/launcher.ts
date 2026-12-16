import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ProductEntry } from '@rain-noyau/extension-contract';
import { openDatabase } from './database';
import { directoryLockFiles, lockDirectory, type DirectoryLock } from './directory-lock';
import { syncDirectories, syncTree } from './durability';
import { migrationJournal, openMigratedData } from './migration';
import { registerModules } from './modules';
import { inside } from './pages';
import { checkTimeout, requireDatabase, upgradeJournal, type UpgradeDeclaration } from './upgrade';

type InstalledProduct = ProductEntry & { upgrade: UpgradeDeclaration };

export interface CandidateInfo {
  dataVersion: number;
  timeoutMs: number;
  startupTimeoutMs?: number;
}

export interface ProductLauncher {
  installation: string;
  directory: string;
  portable?: boolean;
  signal?: AbortSignal;
  command(program: string, directory: string, upgradeId?: string): readonly [string, ...string[]];
  updateOnExit?(request: unknown): ProductLauncher['update'];
  update?: {
    load(program: string, directory: string): InstalledProduct;
    inspect?(program: string, directory: string): Promise<CandidateInfo>;
    download(cache: string): void | Promise<void>;
    unpack(cache: string, candidate: string): void | Promise<void>;
  };
}

async function baseline(product: InstalledProduct, directory: string, lock: DirectoryLock, storedVersion: unknown) {
  const dataVersion = product.migration?.version ?? 1;
  const fresh = storedVersion === undefined && readdirSync(directory).every(name => directoryLockFiles.has(name));
  if (!fresh) requireDatabase(directory);
  if (!product.upgrade.version || (!fresh && (storedVersion ?? 1) !== dataVersion)) throw new Error('请核对升级前的程序和资料版本');
  const { module, operation, input } = product.upgrade.read;
  const registry = registerModules(product);
  const owner = registry.get(module);
  const read = owner?.operations.get(operation);
  if (!owner?.observation?.operations.has(operation) || !read || !('transaction' in read)) {
    throw new Error('请在 observable 中声明升级时读取的操作');
  }
  const { data: db } = openMigratedData(product, directory, lock, {},
    migrating => openDatabase(directory, [...registry.values()], lock, migrating));
  try {
    const value = await db.transaction(owner, (use, snapshot) => read.transaction(input ?? null, use, snapshot), 'read');
    return { directory, version: product.upgrade.version, dataVersion, expected: JSON.stringify(value ?? null) };
  } finally { db.close(); }
}

interface Candidate {
  id: string;
  timeoutMs?: number;
}

function run([file, ...args]: readonly string[], candidate?: Candidate, requestUpdate?: (request: unknown) => void, signal?: AbortSignal) {
  return new Promise<number>((resolve, reject) => {
    const child = spawn(file, args, { stdio: candidate || requestUpdate || signal ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit' });
    function stop() {
      if (child.connected) child.send({ stop: true }, () => {});
    }
    signal?.addEventListener('abort', stop, { once: true });
    child.once('close', () => signal?.removeEventListener('abort', stop));
    let timeout: NodeJS.Timeout | undefined;
    let expired = false;
    function startTimeout(ms: number) {
      timeout = setTimeout(() => {
        expired = true;
        child.kill('SIGKILL');
      }, ms);
    }
    if (candidate?.timeoutMs) startTimeout(candidate.timeoutMs);
    child.on('message', (message: { upgradeId?: string; timeoutMs?: number; update?: unknown }) => {
      if (message?.update !== undefined) requestUpdate?.(message.update);
      if (!candidate || message?.upgradeId !== candidate.id) return;
      if (!message.timeoutMs) {
        clearTimeout(timeout);
        timeout = undefined;
      } else if (!timeout) startTimeout(message.timeoutMs);
    });
    child.once('error', error => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', code => {
      clearTimeout(timeout);
      if (expired) reject(new Error('首次启动超时'));
      else resolve(code ?? 1);
    });
  });
}

function reservedDirectory(path: string) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
  if (!lstatSync(path).isDirectory()) throw new Error('升级工作目录不能是链接：' + path);
  return path;
}

function bindDirectory(options: Partial<Pick<ProductLauncher, 'directory' | 'update' | 'portable'>>, installation: string, exclusive: DirectoryLock) {
  const binding = exclusive.journal;
  binding.exec('CREATE TABLE IF NOT EXISTS product (directory TEXT NOT NULL)');
  const bound = binding.prepare('SELECT directory FROM product').get();
  const portablePath = '../data';
  if (bound && (bound.directory === portablePath) !== !!options.portable) throw new Error('固定安装与便携目录不能互换');
  const requested = options.directory ?? bound?.directory;
  if (typeof requested !== 'string') throw new Error('请先用 serve 启动一次产品，确定原资料目录');
  if (!bound && !options.update && !options.portable) mkdirSync(requested, { recursive: true });
  const directory = realpathSync.native(requested);
  if (inside(installation, directory) || inside(directory, installation)) throw new Error('程序和资料目录须分别存放');
  if (options.portable && directory !== join(installation, portablePath)) throw new Error('请打开配套的便携资料目录');
  const expected = options.portable ? portablePath : directory;
  if (!bound) binding.prepare('INSERT INTO product VALUES (?)').run(expected);
  else if (bound.directory !== expected) throw new Error('请打开原资料目录：' + bound.directory);
  return directory;
}

function lockInstallation(path: string) {
  const installation = realpathSync.native(path);
  const workspace = reservedDirectory(join(installation, '.noyau-upgrade'));
  return { installation, workspace, exclusive: lockDirectory(workspace, () => {}) };
}

export function bindProductDirectory(path: string, directory: string, options?: { portable?: boolean }) {
  const { installation, exclusive } = lockInstallation(path);
  try { return bindDirectory({ directory, portable: options?.portable }, installation, exclusive); }
  finally { exclusive.close(); }
}

async function moveProgram(from: string, to: string) {
  for (let attempt = 0; ; attempt++) {
    try { return renameSync(from, to); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const busy = code === 'EBUSY' || (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES'));
      if (!busy || attempt === 10) throw error;
      await delay(50 * (attempt + 1));
    }
  }
}

function programFiles(installation: string, workspace: string) {
  const program = join(installation, 'current');
  const cache = join(workspace, 'packages');
  const candidate = join(workspace, 'candidate');
  const rollback = join(workspace, 'previous');
  function remove(path: string) {
    rmSync(path, { recursive: true, force: true, maxRetries: 3 });
  }
  return {
    program, candidate,
    check() {
      if (existsSync(rollback)) throw new Error('找不到回退程序对应的升级记录');
      if (!lstatSync(program).isDirectory()) throw new Error('当前程序须为独立目录');
    },
    async prepare(update: NonNullable<ProductLauncher['update']>, journal: ReturnType<typeof upgradeJournal>) {
      await update.download(reservedDirectory(cache));
      journal.phase('解压更新包');
      await update.unpack(cache, reservedDirectory(candidate));
      if (!lstatSync(candidate).isDirectory()) throw new Error('候选程序须为独立目录');
      syncTree(candidate);
      syncDirectories(workspace, installation);
    },
    async replace() {
      await moveProgram(program, rollback);
      syncDirectories(workspace, installation);
      await moveProgram(candidate, program);
      syncDirectories(installation, workspace);
    },
    async restore() {
      if (existsSync(rollback)) {
        if (!lstatSync(rollback).isDirectory()) throw new Error('回退程序不可用');
        if (existsSync(program)) await moveProgram(program, candidate);
        await moveProgram(rollback, program);
        syncDirectories(installation, workspace);
      }
      remove(candidate);
      syncDirectories(workspace);
    },
    cleanup() {
      if (!lstatSync(program).isDirectory()) throw new Error('升级后的程序不可用');
      for (const path of [rollback, cache, candidate]) remove(path);
      syncDirectories(workspace);
    },
  };
}

function openInstallation(installation: string, workspace: string, directory: string) {
  const files = programFiles(installation, workspace);
  async function recover(lock: DirectoryLock, cause?: string) {
    const journal = upgradeJournal(lock);
    const row = journal.current();
    if (row && (row.installation !== installation || row.directory !== directory)) throw new Error('请从上次升级的原入口恢复');
    lock.recover();
    const migration = migrationJournal(directory, lock);
    const dataVersion = migration.record()?.version;
    if (row?.phase === '已准备' && !cause) {
      if (dataVersion !== row.dataVersion) throw new Error('升级前的资料版本与原程序不符');
      requireDatabase(directory);
      files.check();
      return { restored: false, dataVersion, prepared: { id: String(row.id), ...journal.pending() } };
    }
    if (row?.phase === '成功') {
      files.cleanup();
      journal.clear();
    } else if (row && row.phase !== '已恢复') {
      if (dataVersion !== row.dataVersion) throw new Error('回档后的资料版本与原程序不符');
      await files.restore();
      journal.restored(cause ? row.phase + '，' + cause : String(row.phase));
    }
    files.check();
    return { restored: !!row && row.phase !== '成功', cleaned: row?.phase === '成功', dataVersion };
  }

  async function inspect(update: NonNullable<ProductLauncher['update']>): Promise<CandidateInfo> {
    if (update.inspect) return update.inspect(files.candidate, directory);
    const next = update.load(files.candidate, directory);
    return { dataVersion: next.migration?.version ?? 1, timeoutMs: next.upgrade.timeoutMs };
  }

  async function prepare(update?: ProductLauncher['update'], stageOnly = false) {
    const lock = lockDirectory(directory, () => {});
    try {
      const { restored, dataVersion, prepared, cleaned } = await recover(lock);
      if (cleaned) console.log('上次升级成功，已继续清理回退程序和更新包缓存。');
      if (stageOnly && (restored || prepared)) throw new Error('请先用原 serve 命令完成上次更新或恢复');
      if (restored) return;
      const journal = upgradeJournal(lock);
      let pending = prepared;
      try {
        if (!pending) {
          if (!update) return;
          const current = update.load(files.program, directory);
          const source = await baseline(current, directory, lock, dataVersion);
          const id = journal.begin({ installation, ...source });
          await files.prepare(update, journal);
          journal.phase('检查候选程序');
          const next = await inspect(update);
          checkTimeout(next.timeoutMs);
          if (next.startupTimeoutMs !== undefined) checkTimeout(next.startupTimeoutMs);
          const migrating = next.dataVersion !== source.dataVersion;
          const timeoutMs = migrating ? next.startupTimeoutMs : next.timeoutMs;
          if (stageOnly) {
            journal.prepared(migrating, timeoutMs);
            return;
          }
          pending = { id, migrating, timeoutMs };
        }
        journal.phase('程序替换');
        await files.replace();
        journal.phase(pending.migrating ? '资料迁移' : '首次启动');
        return pending;
      } catch (error) {
        if (!journal.current()) throw error;
        await recover(lock, String(error));
        if (stageOnly) throw error;
      }
    } finally { lock.close(); }
  }
  return {
    program: files.program, prepare,
    async finish(cause?: string) {
      const lock = lockDirectory(directory, () => {});
      try { return (await recover(lock, cause)).restored; } finally { lock.close(); }
    },
  };
}

export async function prepareProductUpdate(path: string, update: NonNullable<ProductLauncher['update']>) {
  const { installation, workspace, exclusive } = lockInstallation(path);
  try {
    const directory = bindDirectory({ update }, installation, exclusive);
    await openInstallation(installation, workspace, directory).prepare(update, true);
  } finally { exclusive.close(); }
}

export async function launchProduct(options: ProductLauncher) {
  const { installation, workspace, exclusive } = lockInstallation(options.installation);
  try {
    const directory = bindDirectory(options, installation, exclusive);
    const app = openInstallation(installation, workspace, directory);
    let request: unknown;
    const start = (candidate?: Candidate) => {
      request = undefined;
      if (options.signal?.aborted) return 0;
      return run(options.command(app.program, directory, candidate?.id), candidate,
        options.updateOnExit && (value => { request = value; }), options.signal);
    };
    let update = options.update;
    for (;;) {
      const candidate = await app.prepare(update);
      let code = 1;
      if (candidate) {
        let cause;
        try { code = await start(candidate); } catch (error) { cause = String(error); }
        if (await app.finish(cause)) code = await start();
      } else code = await start();
      if (code !== 0 || request === undefined) return code;
      update = options.updateOnExit?.(request);
      if (!update) return code;
    }
  } finally { exclusive.close(); }
}
