import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { Json, ProductEntry } from '@rain-noyau/extension-contract';
import type { DirectoryLock } from './directory-lock';
import type { RegisteredModule, RegisteredOperation } from './modules';

export interface UpgradeDeclaration {
  version: string;
  timeoutMs: number;
  read: { module: string; operation: string; input?: Json };
  confirm(actual: Json, previous: Json): boolean | Promise<boolean>;
}

export interface HostProduct extends ProductEntry {
  upgrade?: UpgradeDeclaration;
}

export function checkTimeout(timeoutMs: number) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new RangeError('首次启动时限须为有效的正整数毫秒数');
}

export function upgradeJournal({ journal }: DirectoryLock) {
  journal.exec(`CREATE TABLE IF NOT EXISTS program_upgrade (
    id TEXT PRIMARY KEY, installation TEXT NOT NULL, directory TEXT NOT NULL, version TEXT NOT NULL,
    dataVersion INTEGER NOT NULL, expected TEXT, phase TEXT NOT NULL, failure TEXT)`);
  return {
    current: () => journal.prepare('SELECT * FROM program_upgrade').get(),
    begin(source: { installation: string; directory: string; version: string; dataVersion: number; expected: string }) {
      const id = randomUUID();
      journal.prepare("INSERT INTO program_upgrade VALUES (?, ?, ?, ?, ?, ?, '下载', NULL)")
        .run(id, source.installation, source.directory, source.version, source.dataVersion, source.expected);
      return id;
    },
    prepared(migrating: boolean, timeoutMs?: number) {
      // 旧桌面包按列顺序写入 program_upgrade，附加的启动参数单独保存。
      journal.exec('CREATE TABLE IF NOT EXISTS pending_launch (id INTEGER PRIMARY KEY CHECK(id = 1), migrating INTEGER, timeoutMs INTEGER)');
      journal.prepare('INSERT OR REPLACE INTO pending_launch VALUES (1, ?, ?)').run(Number(migrating), timeoutMs ?? null);
      journal.exec("UPDATE program_upgrade SET phase = '已准备'");
    },
    pending() {
      const row = journal.prepare('SELECT * FROM pending_launch WHERE id = 1').get();
      if (!row) throw new Error('找不到待启动的候选程序记录');
      return { migrating: !!row.migrating, timeoutMs: row.timeoutMs === null ? undefined : Number(row.timeoutMs) };
    },
    phase: (name: '解压更新包' | '检查候选程序' | '程序替换' | '资料迁移' | '首次启动' | '成功') =>
      journal.prepare('UPDATE program_upgrade SET phase = ?').run(name),
    restored(failure: string) {
      journal.exec('UPDATE migration SET failure = NULL');
      journal.prepare("UPDATE program_upgrade SET failure = ?, phase = '已恢复', expected = NULL").run(failure);
    },
    clear: () => journal.exec('DELETE FROM program_upgrade'),
  };
}

export function requireDatabase(directory: string) {
  if (realpathSync.native(directory) !== directory || !existsSync(join(directory, 'noyau.sqlite'))) {
    throw new Error('无法打开原资料目录：' + directory);
  }
}

export function recoveryReport(product: HostProduct, directory: string, lock: DirectoryLock) {
  if (!lock.journal.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'program_upgrade'").get()) return;
  const journal = upgradeJournal(lock);
  const row = journal.current();
  if (!row || row.phase === '成功') return;
  if (row.phase !== '已恢复' || !product.upgrade) throw new Error('上次升级未完成，请从原入口启动');
  requireDatabase(directory);
  const version = product.upgrade.version;
  const dataVersion = product.migration?.version ?? 1;
  if (row.version !== version || row.dataVersion !== dataVersion || row.directory !== directory) {
    throw new Error('恢复后的程序或资料与升级前不符');
  }
  return {
    message: `升级失败（${row.failure}），已恢复程序 ${version}，资料目录 ${directory}，资料版本 v${dataVersion}。`,
    acknowledge: journal.clear,
  };
}

export function firstLaunch(product: HostProduct, directory: string, lock: DirectoryLock, id: string) {
  const journal = upgradeJournal(lock);
  const row = journal.current();
  const declaration = product.upgrade;
  const migrating = (product.migration?.version ?? 1) !== row?.dataVersion;
  if (!row || row.id !== id || row.directory !== directory || row.phase !== (migrating ? '资料迁移' : '首次启动')) {
    throw new Error('无法核对本次升级和原资料目录');
  }
  requireDatabase(directory);
  if (!declaration?.version || declaration.version === row.version) throw new Error('候选程序须声明新版程序版本');
  const { timeoutMs, read, confirm } = declaration;
  checkTimeout(timeoutMs);
  if (!product.modules.find(module => module.id === read.module)?.observable?.includes(read.operation)) {
    throw new Error('请在 observable 中声明升级时读取的操作');
  }
  if (!process.connected) throw new Error('须由固定入口直接启动候选程序');
  if (migrating) process.send!({ upgradeId: id, migrating: true });
  const path = '/api/modules/' + encodeURIComponent(read.module) + '/' + encodeURIComponent(read.operation);
  const body = JSON.stringify(read.input ?? null);
  let deadline: number;
  return {
    matches(module: RegisteredModule, operation: RegisteredOperation) {
      return module.id === read.module && module.operations.get(read.operation) === operation;
    },
    start() {
      deadline = performance.now() + timeoutMs;
      if (migrating) {
        journal.phase('首次启动');
        process.send!({ upgradeId: id, timeoutMs });
      }
    },
    async verify(request: (path: string, body: string) => Promise<Json>) {
      const actual = await request(path, body);
      requireDatabase(directory);
      if (await confirm(actual, JSON.parse(String(row.expected))) !== true) throw new Error('产品未确认首次启动就绪');
      if (performance.now() >= deadline) throw new Error('首次启动超时');
      if (!process.connected) throw new Error('固定入口已退出');
      process.send!({ upgradeId: id });
    },
    commit() {
      journal.phase('成功');
    },
  };
}
