import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { InvalidDraft, type Collection, type Model, type ModelFields, type ModelSnapshot, type UseModel } from '@rain-noyau/extension-contract';
import { createCollection, type StoredModel } from './collection';
import type { RegisteredModule } from './modules';

export function openDatabase(directory: string, modules: Iterable<RegisteredModule>) {
  const db = new DatabaseSync(join(directory, 'noyau.sqlite'), { enableForeignKeyConstraints: true });
  const collections = new Map<RegisteredModule, Map<Model, StoredModel>>();
  const sources = new Map<string, StoredModel>();
  try {
    db.exec('PRAGMA synchronous = FULL; PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
    for (const module of modules) {
      const registered = new Map<Model, StoredModel>();
      for (const model of module.models) {
        const collection = createCollection(db, module.id, model);
        registered.set(model, collection);
        sources.set(module.id + ':' + model.name, collection);
      }
      collections.set(module, registered);
    }
    for (const module of collections.keys()) {
      for (const name of module.snapshotModels) {
        if (!sources.has(name)) throw new Error('未注册的快照模型：' + name);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.close();
    throw error;
  }

  function directoryHasData() {
    const internalFiles = new Set(['noyau.sqlite', 'noyau.sqlite-journal', '.noyau-lock.sqlite', '.noyau-lock.sqlite-journal']);
    if (readdirSync(directory).some(file => !internalFiles.has(file))) return true;
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*'").all();
    return tables.some(({ name }) => db.prepare('SELECT 1 FROM "' + String(name).replaceAll('"', '""') + '" LIMIT 1').get());
  }

  async function transaction<Result>(module: RegisteredModule, run: (use: UseModel, snapshot: ModelSnapshot) => Promise<Result>) {
    let active = true;
    function checkActive() {
      if (!active || !db.isTransaction) throw new Error('模块操作已经结束');
    }
    function use<F extends ModelFields>(model: Model<F>): Collection<F> {
      checkActive();
      const stored = collections.get(module)?.get(model);
      if (!stored) throw new Error('本模块未注册模型：' + model.name);
      return {
        create(fields) { checkActive(); return stored.create(fields) as ReturnType<Collection<F>['create']>; },
        get(where, options) { checkActive(); return stored.get(where, options) as ReturnType<Collection<F>['get']>; },
        update(where, changes) { checkActive(); return stored.update(where, changes); },
        remove(where) { checkActive(); return stored.remove(where); },
      };
    }
    function source(name: string) {
      if (!module.snapshotModels.has(name)) throw new InvalidDraft('模块未声明快照模型：' + name);
      return sources.get(name)!;
    }
    const snapshot: ModelSnapshot = {
      *read(model) {
        checkActive();
        const rows = source(model).scan();
        while (true) {
          checkActive();
          const next = rows.next();
          if (next.done) return;
          const { $ref, ...fields } = next.value;
          yield { model, ref: $ref, fields };
        }
      },
      restoreIntoEmpty() {
        checkActive();
        if (directoryHasData()) throw new InvalidDraft('请在空资料目录中导入');
        return ({ model, ref, fields }) => {
          checkActive();
          source(model).restore(ref, fields);
        };
      },
    };
    db.exec('BEGIN');
    try {
      const result = await run(use, snapshot);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    } finally {
      active = false;
    }
  }
  return { transaction, close: () => db.close() };
}
