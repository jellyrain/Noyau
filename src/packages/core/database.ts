import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  InvalidDraft, NonEmptyDirectory, type Collection, type CredentialRestore, type MigrationCollection,
  type MigrationStep, type Model, type ModelFields, type ModelSnapshot, type UseModel,
} from '@rain-noyau/extension-contract';
import { inspectFiles } from './migration-checkpoint';
import { attachmentChecks } from './attachments';
import { createCollection, type StoredModel } from './collection';
import { registerModules, type RegisteredModule, type RegisteredOperation } from './modules';
import type { ModuleObservation } from './observation';
import { directoryLockFiles, type DirectoryLock } from './directory-lock';

function openStorage(directory: string | null, modules: readonly RegisteredModule[], migrating = false) {
  const db = new DatabaseSync(directory === null ? ':memory:' : join(directory, 'noyau.sqlite'), { enableForeignKeyConstraints: true });
  const collections = new Map<RegisteredModule, Map<Model, StoredModel>>();
  const sources = new Map<string, { collection: StoredModel; model: Model; owner: RegisteredModule }>();
  let attachments;
  try {
    db.function('noyau_lower', { deterministic: true, directOnly: true },
      value => typeof value === 'string' ? value.toLowerCase() : null);
    db.exec('PRAGMA synchronous = FULL; PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
    for (const module of modules) {
      const registered = new Map<Model, StoredModel>();
      for (const model of module.models) {
        const collection = createCollection(db, module.id, model);
        registered.set(model, collection);
        sources.set(module.id + ':' + model.name, { collection, model, owner: module });
      }
      collections.set(module, registered);
    }
    for (const module of collections.keys()) {
      for (const name of module.snapshotModels) {
        if (!sources.has(name)) throw new Error('未注册的快照模型：' + name);
      }
    }
    attachments = attachmentChecks(modules, sources);
    if (migrating) attachments?.checkAll();
    db.exec('COMMIT');
  } catch (error) {
    db.close();
    throw error;
  }

  function tables() {
    return db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*'").all()
      .map(row => String(row.name));
  }
  function modelCounts() {
    const models: Record<string, number> = {};
    for (const name of tables()) {
      if (name.split(':').length !== 2) continue;
      const count = Number(db.prepare('SELECT COUNT(*) AS total FROM "' + name.replaceAll('"', '""') + '"').get()!.total);
      if (count) models[name] = count;
    }
    return models;
  }
  function directoryHasData() {
    const internalFiles = new Set(['noyau.sqlite', 'noyau.sqlite-journal', ...directoryLockFiles]);
    if (directory !== null && readdirSync(directory).some(file => !internalFiles.has(file))) return true;
    return tables().some(name => db.prepare('SELECT 1 FROM "' + name.replaceAll('"', '""') + '" LIMIT 1').get());
  }
  return { db, collections, sources, attachments, directoryHasData, modelCounts };
}

export function runMigrationStep(directory: string, step: MigrationStep) {
  let db: DatabaseSync | undefined;
  let active = true;
  const models = new Map<string, { model: Model; collection: StoredModel }>();
  function use<F extends ModelFields>(id: string, model: Model<F>): MigrationCollection<F> {
    if (!active) throw new Error('迁移步骤已经结束');
    const name = id + ':' + model.name.toLowerCase();
    let known = models.get(name);
    if (known && known.model !== model) throw new Error('同一步骤重复声明迁移模型：' + name);
    if (!known) {
      registerModules({ page: directory, modules: [{ id, models: [model], operations: {} }] });
      if (!db) {
        db = openStorage(directory, []).db;
        db.exec('BEGIN');
      }
      known = { model, collection: createCollection(db, id, model, 'migration') };
      models.set(name, known);
    }
    const { get, count, update, remove } = known.collection;
    return { get: get as Collection<F>['get'], count, update, remove };
  }
  try {
    if (step(directory, use) !== undefined) throw new Error('迁移步骤须同步完成并返回 undefined');
    db?.exec('COMMIT');
  } finally {
    active = false;
    db?.close();
  }
}

export function openDatabase(directory: string, modules: readonly RegisteredModule[], lock: DirectoryLock, migrating = false) {
  let revision = 0;
  let preview: { token: string; file: string; version: string; target: string } | undefined;
  function inspectTarget(stage?: string) {
    const files = readdirSync(directory).filter(name => name !== stage &&
      !directoryLockFiles.has(name) && name !== 'noyau.sqlite' && name !== 'noyau.sqlite-journal');
    const target = revision + ':' + inspectFiles(directory, files).digest;
    return { target, files };
  }
  function checkTarget(target: string, stage?: string) {
    if (inspectTarget(stage).target !== target) throw new NonEmptyDirectory('目标资料已变化，请重新预览并确认');
  }
  function takePreview(token: string) {
    if (!preview || preview.token !== token) throw new NonEmptyDirectory('请重新预览并确认整份替换');
    const selected = preview;
    preview = undefined;
    return selected;
  }
  const tasks = modules.find(module => module.scheduleRestoredPlans);
  const credentials = modules.find(module => module.exportCredentials);
  const push = modules.find(module => module.registerPush);
  function reopen(checkMigration = false) {
    lock.recover();
    return openStorage(directory, modules, checkMigration);
  }
  let live: ReturnType<typeof openStorage> | undefined = reopen(migrating);
  async function transaction<Result>(module: RegisteredModule, run: (use: UseModel, snapshot: ModelSnapshot) => Result | Promise<Result>,
    mode: 'read' | 'write' = 'write', { operation, runId }: { operation?: RegisteredOperation; runId?: string } = {}) {
    const original = live ??= reopen();
    let current = original;
    let stage: string | undefined;
    let confirmed: string | undefined;
    let recheckPackage: (() => void) | undefined;
    let modified = module === credentials && (operation === module.operations.get('set') || operation === module.operations.get('remove'));
    let active = true;
    const changed = new Set<ModuleObservation>();
    const restored = new Set<RegisteredModule>();
    let writeFailure: { error: unknown } | undefined;
    function requireSuccess<T>(write: () => T): T {
      try {
        return write();
      } catch (error) {
        writeFailure ??= { error };
        throw error;
      }
    }
    function checkWrites() {
      if (writeFailure) throw writeFailure.error;
    }
    function markChanged(owner: RegisteredModule) {
      modified = true;
      if (owner.observation) changed.add(owner.observation);
    }
    function checkActive(storage = current) {
      if (!active || !current.db.isTransaction) throw new Error('模块操作已经结束');
      if (storage !== current) throw new Error('资料目录已替换');
    }
    function checkWritable(storage = current) {
      checkActive(storage);
      if (mode === 'read') throw new InvalidDraft('订阅读取不可修改资料');
    }
    function scopedUse(owner: RegisteredModule): UseModel {
      return model => collection(owner, model);
    }
    function collection<F extends ModelFields>(owner: RegisteredModule, model: Model<F>): Collection<F> {
      checkActive();
      const storage = current;
      const stored = storage.collections.get(owner)?.get(model);
      if (!stored) throw new Error('本模块未注册模型：' + model.name);
      function writing() {
        checkWritable(storage);
        markChanged(owner);
      }
      const checkAttachments = (fields: Record<string, unknown>) => {
        const attachments = storage.attachments;
        if (attachments) requireSuccess(() => attachments.checkWrite(stored, fields));
      };
      const api: Collection<F> = {
        batch(items) {
          checkWritable(storage);
          return requireSuccess(() => {
            if (!Array.isArray(items)) throw new InvalidDraft('批量写入须提供数组');
            return Array.from(items, item => {
              const operation = item?.operation;
              if (operation === 'create') return { status: 'created', record: api.create(item.fields) };
              if (operation === 'upsert') return api.upsert(item.key, item.fields);
              if (operation === 'insertIgnore') return api.insertIgnore(item.key, item.fields);
              throw new InvalidDraft('无效的批量写入操作');
            });
          });
        },
        create(fields) {
          writing();
          const record = stored.create(fields);
          checkAttachments(record);
          return record as ReturnType<Collection<F>['create']>;
        },
        upsert(key, fields) {
          checkWritable(storage);
          const result = stored.upsert(key, fields);
          checkAttachments(result.record);
          markChanged(owner);
          return result as ReturnType<Collection<F>['upsert']>;
        },
        insertIgnore(key, fields) {
          checkWritable(storage);
          const result = stored.insertIgnore(key, fields);
          if (result.status === 'created') {
            checkAttachments(result.record);
            markChanged(owner);
          }
          return result as ReturnType<Collection<F>['insertIgnore']>;
        },
        get(where, options) { checkActive(storage); return stored.get(where, options) as ReturnType<Collection<F>['get']>; },
        count(where) { checkActive(storage); return stored.count(where); },
        update(where, changes) {
          writing();
          const count = stored.update(where, changes);
          if (count) checkAttachments(changes);
          return count;
        },
        remove(where) { writing(); return stored.remove(where); },
      };
      return api;
    }
    function source(name: string) {
      if (!module.snapshotModels.has(name)) throw new InvalidDraft('模块未声明快照模型：' + name);
      return current.sources.get(name)!;
    }
    const snapshot: ModelSnapshot = {
      keyFields(model) {
        checkActive();
        return [...source(model).collection.keyFields];
      },
      *read(model) {
        checkActive();
        const storage = current;
        const rows = source(model).collection.scan();
        while (true) {
          checkActive(storage);
          const next = rows.next();
          if (next.done) return;
          const { $ref, ...fields } = next.value;
          yield { model, ref: $ref, fields };
        }
      },
      restoreIntoEmpty() {
        checkWritable();
        if (current.directoryHasData()) throw new NonEmptyDirectory('请在空资料目录中导入，或确认整份替换');
        return inserter();
      },
      replaceAll() {
        checkWritable();
        if (current !== original) throw new Error('本次操作已开始替换资料目录');
        try {
          const folder = lock.beginReplacement();
          stage = basename(folder);
          current = openStorage(folder, modules);
          current.db.exec('BEGIN');
          restored.clear();
        } catch (error) {
          if (current !== original) current.db.close();
          current = original;
          lock.recover();
          throw error;
        }
        return inserter();
      },
    };
    const includeAttachments = module.id === 'transfer' && !!original.attachments;
    if (includeAttachments) {
      snapshot.withAttachments = function* (records) {
        const storage = current;
        const attachments = storage.attachments!;
        const required = new Set<string>();
        for (const record of records) {
          checkActive(storage);
          const { collection } = source(record.model);
          for (const digest of attachments.references(collection, record.fields)) required.add(digest);
          yield record;
        }
        for (const digest of required) {
          checkActive(storage);
          yield attachments.readOriginal(digest);
        }
      };
    }
    let vault: CredentialRestore | undefined;
    const authorized = (name: string) => module.id === 'transfer' && module.management.has(name) &&
      operation === module.operations.get(name);
    if (authorized('preview')) {
      preview = undefined;
      const inspect = credentials?.previewCredentials;
      if (inspect) snapshot.previewCredentials = entries => {
        checkActive();
        return inspect(entries);
      };
      snapshot.previewRestore = (record, converted) => {
        checkActive();
        if (module.snapshotModels.has(record.model)) return source(record.model).owner.previewRestore?.(record, converted);
      };
      snapshot.validateReplacement = records => {
        checkActive();
        const copy = openStorage(null, modules);
        try {
          copy.db.exec('BEGIN');
          for (const { model, ref, fields } of records) {
            if (!module.snapshotModels.has(model) && !(includeAttachments && model === 'attachments:original')) {
              throw new InvalidDraft('模块未声明快照模型：' + model);
            }
            copy.sources.get(model)!.collection.restore(ref, fields);
          }
          copy.attachments?.checkAll(true);
        } finally {
          copy.db.close();
        }
      };
      snapshot.previewReplacement = (file, version) => {
        checkActive();
        const { target, files } = inspectTarget();
        const models = current.modelCounts();
        preview = { token: randomUUID(), file, target, version };
        return { token: preview.token, models, files };
      };
    }
    if (authorized('cancelImport')) snapshot.cancelReplacement = token => {
      checkActive();
      takePreview(token);
    };
    if (authorized('import')) snapshot.confirmReplacement = (token, recheck) => {
      checkWritable();
      const selected = takePreview(token);
      confirmed = selected.target;
      checkTarget(confirmed);
      if (recheck) recheckPackage = () => recheck(selected.file, selected.version);
      return { file: selected.file, version: selected.version };
    };
    if (authorized('exportCredentials') && credentials?.exportCredentials) {
      const backup = credentials.exportCredentials;
      snapshot.exportCredentials = refs => {
        checkActive();
        return backup(refs, scopedUse(credentials));
      };
    }
    if (authorized('import') && credentials?.prepareCredentials) {
      const prepare = credentials.prepareCredentials;
      snapshot.restoreCredentials = async entries => {
        checkWritable();
        if (original === current || vault) throw new InvalidDraft('请在整份恢复时导入凭据');
        vault = await prepare(entries, scopedUse(credentials));
      };
    }
    function inserter(): ReturnType<ModelSnapshot['restoreIntoEmpty']> {
      const storage = current;
      return ({ model, ref, fields }) => {
        checkActive(storage);
        const { collection, owner } = includeAttachments && model === 'attachments:original'
          ? storage.sources.get(model)! : source(model);
        collection.restore(ref, fields);
        restored.add(owner);
        markChanged(owner);
      };
    }
    original.db.exec('BEGIN');
    try {
      const use = scopedUse(module);
      if (push?.registerPush) {
        const register = push.registerPush;
        use.registerPush = input => {
          checkWritable();
          return requireSuccess(() => register(input, scopedUse(push), runId));
        };
      }
      const result = await run(use, snapshot);
      checkWrites();
      for (const owner of restored) {
        await owner.afterRestore?.(scopedUse(owner));
        checkWrites();
      }
      if (restored.size) current.attachments?.checkAll(includeAttachments);
      if (tasks?.scheduleRestoredPlans && restored.has(tasks)) {
        if (tasks.scheduleRestoredPlans(scopedUse(tasks)) !== undefined) throw new Error('恢复计划须同步完成');
        checkWrites();
      }
      if (confirmed) checkTarget(confirmed, stage);
      recheckPackage?.();
      if (current !== original) {
        current.db.exec('COMMIT');
        current.db.close();
        current = original;
        original.db.close();
        live = undefined;
        lock.markReady(vault);
        live = reopen();
        modules.forEach(markChanged);
      } else original.db.exec('COMMIT');
      if (modified) revision++;
      for (const observation of changed) observation.changed();
      return result;
    } catch (error) {
      if (live && original.db.isTransaction) original.db.exec('ROLLBACK');
      if (current !== original) {
        current.db.close();
        lock.recover();
      }
      throw error;
    } finally {
      active = false;
    }
  }
  function canConfirm(input: unknown) {
    return preview && input && typeof input === 'object' && 'token' in input && input.token === preview.token;
  }
  return { transaction, canConfirm, close: () => live?.db.close() };
}
