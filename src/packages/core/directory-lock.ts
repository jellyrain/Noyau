import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class DataDirectoryInUseError extends Error {
  constructor(cause: unknown) {
    super('资料目录正在使用，请关闭占用它的实例后重试', { cause });
  }
}

export function lockDirectory(directory: string) {
  const lock = new DatabaseSync(join(directory, '.noyau-lock.sqlite'), { timeout: 0 });
  try {
    // IMMEDIATE 只竞争唯一的写事务，避免并发读锁同时升级为排他锁。进程退出即释放。
    lock.exec('BEGIN IMMEDIATE');
  } catch (error) {
    lock.close();
    if (error instanceof Error && 'errcode' in error && error.errcode === 5 /* SQLITE_BUSY */) {
      throw new DataDirectoryInUseError(error);
    }
    throw error;
  }
  return lock;
}
