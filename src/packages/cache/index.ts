import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { InvalidDraft, type ActionContext, type ProductModule } from '@rain-noyau/extension-contract';

type Context = Pick<ActionContext, 'directory' | 'signal'>;
type Build = () => Uint8Array | null | Promise<Uint8Array | null>;

export interface CacheModule extends ProductModule {
  withFile<T>(context: Context, category: string, key: string,
    build: Build, read: (bytes: Uint8Array) => T | Promise<T>): Promise<T | null>;
}

function storage<T>({ directory }: Context, use: (db: DatabaseSync) => T, empty?: () => T) {
  const file = join(directory, 'noyau-cache.sqlite');
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info && empty) return empty();
  if (info && (!info.isFile() || info.nlink !== 1)) throw new Error('缓存文件不可用');
  const db = new DatabaseSync(file);
  try {
    if (!info) {
      db.exec(`
        PRAGMA auto_vacuum = FULL;
        BEGIN;
        PRAGMA application_id = 0x4e594341;
        CREATE TABLE files (category TEXT NOT NULL, key TEXT NOT NULL, content BLOB NOT NULL, used INTEGER, PRIMARY KEY(category, key));
        CREATE INDEX recent ON files(used);
        CREATE TABLE settings (capacity INTEGER);
        INSERT INTO settings VALUES (NULL);
        COMMIT;
      `);
    } else if (db.prepare('PRAGMA application_id').get()?.application_id !== 0x4e594341) {
      throw new Error('缓存文件名已被其他资料占用');
    }
    db.exec('BEGIN');
    const result = use(db);
    db.exec('COMMIT');
    return result;
  } finally { db.close(); }
}

export function createCacheModule(categories: readonly string[]): CacheModule {
  const declared = new Set(categories);
  for (const name of declared) {
    if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new Error('无效的缓存类别');
  }
  function category(value: unknown) {
    if (typeof value !== 'string' || !declared.has(value)) throw new InvalidDraft('未声明的缓存类别');
    return value;
  }
  function stats(db?: DatabaseSync) {
    const query = db?.prepare('SELECT count(*) AS files, coalesce(sum(length(content)), 0) AS bytes FROM files WHERE category = ?');
    const categories = Array.from(declared, category => {
      const row = query?.get(category) ?? { bytes: 0, files: 0 };
      return { category, files: Number(row.files), bytes: Number(row.bytes) };
    });
    const capacity = (db?.prepare('SELECT capacity FROM settings').get()?.capacity ?? null) as number | null;
    return { capacity, categories, bytes: categories.reduce((total, row) => total + row.bytes, 0) };
  }
  const active = new Map<string, { readers: number; data: Promise<Uint8Array | null>; retry: boolean }>();

  function trim(db: DatabaseSync, context: Context, clear?: Set<string>) {
    let { capacity, bytes } = stats(db);
    if (!clear && (capacity === null || bytes <= capacity)) return;
    const remove = db.prepare('DELETE FROM files WHERE rowid = ?');
    for (const item of db.prepare('SELECT rowid, category, key, length(content) AS bytes FROM files ORDER BY used').all()) {
      if (!(clear ?? declared).has(String(item.category))) continue;
      const file = active.get(JSON.stringify([context.directory, item.category, item.key]));
      if (file) {
        if (!clear) file.retry = true;
        continue;
      }
      remove.run(item.rowid);
      bytes -= Number(item.bytes);
      if (!clear && bytes <= capacity!) break;
    }
  }
  async function load(context: Context, name: string, id: string, build: Build) {
    const content = storage(context, db => db.prepare(
      'UPDATE files SET used = (SELECT max(used) + 1 FROM files) WHERE category = ? AND key = ? RETURNING content'
    ).get(name, id)?.content as Uint8Array | undefined, () => undefined);
    if (content) return content;
    const bytes = await build();
    if (bytes === null) return null;
    storage(context, db => {
      db.prepare('INSERT INTO files VALUES (?, ?, ?, (SELECT coalesce(max(used), 0) + 1 FROM files))').run(name, id, bytes);
      trim(db, context);
    });
    return bytes;
  }

  return {
    id: 'cache',
    management: ['stats', 'clear', 'setCapacity'],
    operations: {},
    actions: {
      stats(_, context) { return storage(context, stats, stats); },
      setCapacity(input, context) {
        const bytes = input && typeof input === 'object' && 'bytes' in input ? input.bytes : undefined;
        if (bytes !== null && (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0)) {
          throw new InvalidDraft('容量须为非负整数字节数或 null');
        }
        return storage(context, db => {
          db.prepare('UPDATE settings SET capacity = ?').run(bytes);
          trim(db, context);
          return stats(db);
        });
      },
      clear(input, context) {
        const targets = input === null ? declared : new Set([
          category(input && typeof input === 'object' && 'category' in input && input.category),
        ]);
        return storage(context, db => {
          trim(db, context, targets);
          return stats(db);
        }, stats);
      },
    },
    async withFile(context, name, key, build, read) {
      category(name);
      if (typeof key !== 'string' || !key) throw new InvalidDraft('无效的缓存标识');
      const id = JSON.stringify(key);
      const token = JSON.stringify([context.directory, name, id]);
      let file = active.get(token);
      if (!file) {
        const data = Promise.resolve().then(() => load(context, name, id, build));
        file = { readers: 0, data, retry: false };
        active.set(token, file);
      }
      file.readers++;
      try {
        const bytes = await file.data;
        return bytes === null ? null : await read(new Uint8Array(bytes));
      } finally {
        if (--file.readers === 0) {
          active.delete(token);
          if (file.retry) storage(context, db => trim(db, context));
        }
      }
    },
  };
}
