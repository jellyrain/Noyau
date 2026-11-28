import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ModuleStore } from '@noyau/extension-contract';

export function openRecords(directory: string) {
  const db = new DatabaseSync(join(directory, 'noyau.sqlite'));
  try {
    db.exec(`
      PRAGMA locking_mode = EXCLUSIVE;
      BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS module_records (
        module TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (module, key)
      );
      COMMIT;
    `);
    const read = db.prepare('SELECT value FROM module_records WHERE module = ? AND key = ?');
    const write = db.prepare('INSERT OR REPLACE INTO module_records (module, key, value) VALUES (?, ?, ?)');
    const remove = db.prepare('DELETE FROM module_records WHERE module = ? AND key = ?');
    const list = db.prepare('SELECT key, value FROM module_records WHERE module = ? ORDER BY key');

    async function transaction<Result>(module: string, run: (store: ModuleStore) => Promise<Result>) {
      let active = true;
      function checkActive() {
        if (!active) throw new Error('模块操作已经结束');
      }
      const store: ModuleStore = {
        get(key) {
          checkActive();
          const row = read.get(module, key);
          return row && JSON.parse(row.value as string);
        },
        set(key, value) {
          checkActive();
          write.run(module, key, JSON.stringify(value));
        },
        delete(key) {
          checkActive();
          remove.run(module, key);
        },
        entries() {
          checkActive();
          return list.all(module).map(row => [row.key as string, JSON.parse(row.value as string)]);
        },
      };
      db.exec('BEGIN');
      try {
        const result = await run(store);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      } finally {
        active = false;
      }
    }
    return { transaction, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}
