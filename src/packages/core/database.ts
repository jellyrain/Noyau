import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Collection, Model, ModelFields, UseModel } from '@rain-noyau/extension-contract';
import { createCollection, type StoredModel } from './collection';
import type { RegisteredModule } from './modules';

export function openDatabase(directory: string, modules: Iterable<RegisteredModule>) {
  const db = new DatabaseSync(join(directory, 'noyau.sqlite'), { enableForeignKeyConstraints: true });
  const collections = new Map<RegisteredModule, Map<Model, StoredModel>>();
  try {
    db.exec('PRAGMA synchronous = FULL; PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
    for (const module of modules) {
      const registered = new Map<Model, StoredModel>();
      for (const model of module.models) registered.set(model, createCollection(db, module.id, model));
      collections.set(module, registered);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.close();
    throw error;
  }

  async function transaction<Result>(module: RegisteredModule, run: (use: UseModel) => Promise<Result>) {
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
    db.exec('BEGIN');
    try {
      const result = await run(use);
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
