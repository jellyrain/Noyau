import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export class DataDirectoryInUseError extends Error {
  constructor(cause: unknown) {
    super('资料目录正在使用，请关闭占用它的实例后重试', { cause });
  }
}

export function lockDirectory(directory: string, checkReplacement: () => void) {
  const lock = new DatabaseSync(join(directory, '.noyau-lock.sqlite'), { timeout: 100 });
  try {
    // 先取得写事务，再切换为提交后仍持锁的独占模式，避免竞争者各自保留读锁。
    lock.exec('PRAGMA synchronous = FULL; BEGIN IMMEDIATE; PRAGMA locking_mode = EXCLUSIVE');
    lock.exec('CREATE TABLE IF NOT EXISTS replacement (id INTEGER PRIMARY KEY CHECK(id = 1), stage TEXT NOT NULL, ready INTEGER NOT NULL); COMMIT');
  } catch (error) {
    lock.close();
    if (error instanceof Error && 'errcode' in error && error.errcode === 5 /* SQLITE_BUSY */) {
      throw new DataDirectoryInUseError(error);
    }
    throw error;
  }
  function beginReplacement() {
    checkReplacement();
    const name = '.noyau-import-' + randomUUID();
    const stage = join(directory, name);
    if (lstatSync(stage, { throwIfNoEntry: false })) throw new Error('暂存资料目录已存在');
    lock.prepare('INSERT INTO replacement VALUES (1, ?, 0)').run(name);
    mkdirSync(stage, { mode: 0o700 });
    return stage;
  }

  function recover() {
    const row = lock.prepare('SELECT stage, ready FROM replacement WHERE id = 1').get();
    if (!row) return;
    const name = String(row.stage);
    if (!/^\.noyau-import-[0-9a-f-]{36}$/.test(name)) throw new Error('无效的导入恢复记录');
    const stage = join(directory, name);
    const info = lstatSync(stage, { throwIfNoEntry: false });
    if (info && !info.isDirectory()) throw new Error('无效的暂存资料目录');
    const next = join(stage, 'noyau.sqlite');
    // 新库移出暂存目录即表示切换完成。中断后可重复清理旧文件，或直接结束恢复。
    if (row.ready && lstatSync(next, { throwIfNoEntry: false })) {
      for (const entry of readdirSync(directory)) {
        if (entry !== name && !directoryLockFiles.has(entry)) rmSync(join(directory, entry), { recursive: true, force: true });
      }
      renameSync(next, join(directory, 'noyau.sqlite'));
    }
    rmSync(stage, { recursive: true, force: true });
    lock.exec('DELETE FROM replacement');
  }
  return {
    journal: lock,
    beginReplacement,
    markReady: () => lock.exec('UPDATE replacement SET ready = 1 WHERE id = 1'),
    recover,
    close: () => lock.close(),
  };
}

export const directoryLockFiles = new Set(['.noyau-lock.sqlite', '.noyau-lock.sqlite-journal']);
export type DirectoryLock = ReturnType<typeof lockDirectory>;
