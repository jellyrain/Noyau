import type { PortableOptions } from './portable';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ProductEntry } from '@rain-noyau/extension-contract';
import { runMigrationStep } from './database';
import { directoryLockFiles, type DirectoryLock } from './directory-lock';
import { syncDirectories, syncTree } from './durability';
import { copyForMigration, inspectFiles } from './migration-checkpoint';

export interface MigrationOptions {
  portable?: PortableOptions;
  retryMigration?: boolean;
  upgrading?: boolean;
  upgradeId?: string;
}

export interface HostMigrationOptions<Host> {
  portable?: PortableOptions;
  retryMigration?: boolean;
  upgradeId?: string;
  confirmUpgrade?(host: Host): void | Promise<void>;
}

function entries(directory: string, stage?: string) {
  return readdirSync(directory).filter(name => name !== stage && !directoryLockFiles.has(name));
}

function moveEntries(from: string, to: string, names: readonly string[]) {
  for (const name of names) renameSync(join(from, name), join(to, name));
  syncDirectories(to, from);
}

export class MigrationRecoveryError extends Error {
  constructor(reason: string, readonly restoredVersion: number, options?: ErrorOptions) {
    super(`迁移失败（${reason}），已恢复资料版本 v${restoredVersion}。请明确重试迁移。`, options);
  }
}

export function migrationJournal(directory: string, lock: DirectoryLock) {
  const journal = lock.journal;
  journal.exec(`CREATE TABLE IF NOT EXISTS migration (
    id INTEGER PRIMARY KEY CHECK(id = 1), version INTEGER NOT NULL, stage TEXT, phase TEXT, digest TEXT, failure TEXT)`);
  const record = () => journal.prepare('SELECT * FROM migration WHERE id = 1').get();
  const setPhase = (phase: string) => journal.prepare('UPDATE migration SET phase = ? WHERE id = 1').run(phase);
  function recover() {
    const row = record();
    if (!row?.stage) return;
    const name = String(row.stage);
    if (!/^\.noyau-migration-[0-9a-f-]{36}$/.test(name)) throw new Error('无效的迁移保护点路径');
    const stage = join(directory, name);
    const info = lstatSync(stage, { throwIfNoEntry: false });
    if (info && !info.isDirectory()) throw new Error('无效的迁移保护点目录');
    if (row.phase === 'working') rmSync(stage, { recursive: true, force: true });
    const original = join(stage, 'original');
    let phase = row.phase;
    if (phase === 'installing' || phase === 'moving' || phase === 'returning') {
      if (!lstatSync(original, { throwIfNoEntry: false })?.isDirectory()) throw new Error('迁移保护点不可用');
      if (phase === 'installing') {
        if (inspectFiles(original, readdirSync(original)).digest !== row.digest) throw new Error('迁移保护点内容校验失败');
        for (const entry of entries(directory, name)) rmSync(join(directory, entry), { recursive: true, force: true });
        syncDirectories(directory);
      }
      // moving 时尚未安装新资料；returning 时已移回的文件必须保留。
      setPhase('returning');
      moveEntries(original, directory, readdirSync(original));
      if (inspectFiles(directory, entries(directory, name)).digest !== row.digest) throw new Error('恢复后的资料校验失败');
      phase = 'working';
    }
    if (phase === 'working') {
      journal.exec("UPDATE migration SET phase = 'clean', failure = coalesce(failure, '迁移中断') WHERE id = 1");
    } else if (phase !== 'clean') throw new Error('无效的迁移恢复记录');
    rmSync(stage, { recursive: true, force: true });
    syncDirectories(directory);
    journal.exec('UPDATE migration SET stage = NULL, phase = NULL WHERE id = 1');
  }
  recover();
  return { record, setPhase, recover };
}

export function openMigratedData<T extends { close(): void }>(product: ProductEntry, directory: string,
  lock: DirectoryLock, options: MigrationOptions, open: (migrating: boolean) => T) {
  const journal = lock.journal;
  const { record, setPhase, recover } = migrationJournal(directory, lock);
  const target = product.migration?.version ?? 1;
  if (!Number.isSafeInteger(target) || target < 1) throw new RangeError('资料版本须为正的安全整数');
  const stored = record();
  const version = stored ? Number(stored.version) : entries(directory).length ? 1 : target;
  if (!stored) journal.prepare('INSERT INTO migration (id, version) VALUES (1, ?)').run(version);
  if (version > target) throw new Error(`资料版本 v${version} 比产品支持的 v${target} 更新`);
  if (version === target && !options.upgrading) {
    const failure = stored?.failure != null ? new MigrationRecoveryError(String(stored.failure), version).message : undefined;
    return { data: open(false), failure, awaitingConfirmation: false, confirm() {}, rollback(_reason?: unknown) {} };
  }
  if (stored?.failure != null && !options.retryMigration) throw new MigrationRecoveryError(String(stored.failure), version);
  const name = '.noyau-migration-' + randomUUID();
  const stage = join(directory, name);
  const candidate = join(stage, 'candidate');
  const original = join(stage, 'original');
  let data: T;
  try {
    if (version < target && typeof product.migration?.validate !== 'function') throw new Error('产品须声明目标资料校验方法');
    const additionalBytes = product.migration?.additionalBytes ?? 0;
    if (!Number.isSafeInteger(additionalBytes) || additionalBytes < 0) throw new RangeError('迁移新增空间须为非负的安全整数');
    const steps = [];
    for (let from = version; from < target; from++) {
      const step = product.migration?.steps?.[from];
      if (typeof step !== 'function') throw new Error(`缺少从 v${from} 到 v${from + 1} 的迁移步骤`);
      steps.push(step);
    }
    if (lstatSync(stage, { throwIfNoEntry: false })) throw new Error('迁移临时目录已存在');
    journal.prepare("UPDATE migration SET phase = 'working', stage = ?, failure = NULL WHERE id = 1").run(name);
    mkdirSync(stage, { mode: 0o700 });
    mkdirSync(candidate);
    mkdirSync(original);
    const digest = copyForMigration(directory, candidate, entries(directory, name), additionalBytes);
    for (const step of steps) runMigrationStep(candidate, step);
    const migrated = readdirSync(candidate);
    if (migrated.some(entry => entry === name || directoryLockFiles.has(entry))) throw new Error('迁移步骤创建了保留文件');
    syncTree(candidate);
    syncDirectories(original, stage, directory);
    journal.prepare("UPDATE migration SET phase = 'moving', digest = ? WHERE id = 1").run(digest);
    moveEntries(directory, original, entries(directory, name));
    setPhase('installing');
    moveEntries(candidate, directory, migrated);
    if (version < target && product.migration!.validate(directory) !== undefined) throw new Error('迁移校验须同步完成并返回 undefined');
    data = open(true);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (record()?.phase === 'working') rmSync(stage, { recursive: true, force: true });
    journal.prepare('UPDATE migration SET failure = ? WHERE id = 1').run(reason);
    recover();
    throw new MigrationRecoveryError(reason, version, { cause: error });
  }
  const migration = { data, failure: undefined, awaitingConfirmation: true, confirm(recordSuccess?: () => void) {
    if (!migration.awaitingConfirmation) return;
    journal.exec('BEGIN');
    try {
      journal.prepare("UPDATE migration SET phase = 'clean', version = ? WHERE id = 1").run(target);
      recordSuccess?.();
      journal.exec('COMMIT');
    } catch (error) {
      if (journal.isTransaction) journal.exec('ROLLBACK');
      throw error;
    }
    migration.awaitingConfirmation = false;
    recover();
  }, rollback(reason?: unknown) {
    if (!migration.awaitingConfirmation) return;
    if (reason !== undefined) journal.prepare('UPDATE migration SET failure = ? WHERE id = 1').run(reason instanceof Error ? reason.message : String(reason));
    recover();
    migration.awaitingConfirmation = false;
  } };
  if (!options.upgrading) {
    try { migration.confirm(); } catch (error) { data.close(); throw error; }
  }
  return migration;
}
