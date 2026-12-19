import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defineModel, InvalidDraft, json, type ActionContext, type ProductModule } from '@rain-noyau/extension-contract';
import { localDirectory, type LocalContext } from './local-directory';

const Preference = defineModel('preference', { key: '', value: json('') }, { unique: [['key']] });

type SettingValue = string | number | boolean;

type Declaration<T> = {
  scope: 'data' | 'local' | 'desktop' | 'server';
  default: T;
  version?: number;
  migrate?(value: SettingValue, fromVersion: number): T;
  validate?(value: T): string | undefined;
};

export type Setting =
  | ({ type: 'string' } & Declaration<string>)
  | ({ type: 'number' } & Declaration<number>)
  | ({ type: 'boolean' } & Declaration<boolean>)
  | ({ type: 'credentialRef'; refs: readonly string[] } & Declaration<string>);

function validName(value: unknown) {
  return typeof value === 'string' && value.trim() && !/[\p{Surrogate}\u0000]/u.test(value);
}

function appliesTo(scope: Setting['scope'], host: ActionContext['host']) {
  return scope === 'data' || scope === 'local' || scope === host;
}

function runRule<T>(name: string, key: string, run: () => T) {
  let result: T;
  try {
    result = run();
  } catch {
    throw new InvalidDraft(name + '失败：' + key);
  }
  if (result instanceof Promise) {
    void result.catch(() => {});
    throw new InvalidDraft(name + '须同步完成：' + key);
  }
  return result;
}

function checked(key: string, setting: Setting, value: unknown) {
  function validate<T>(declaration: Declaration<T>, item: T) {
    const reason = runRule('设置校验', key, () => declaration.validate?.(item));
    if (reason !== undefined) {
      if (typeof reason !== 'string' || !reason.trim()) throw new InvalidDraft('设置校验须返回错误原因或 undefined：' + key);
      throw new InvalidDraft(key + '：' + reason);
    }
    return item;
  }
  if (setting.type === 'string' && typeof value === 'string') return validate(setting, value);
  if (setting.type === 'boolean' && typeof value === 'boolean') return validate(setting, value);
  if (setting.type === 'number' && typeof value === 'number' && Number.isFinite(value)) return validate(setting, value);
  if (setting.type === 'credentialRef') {
    if (typeof value !== 'string' || !setting.refs.includes(value)) throw new InvalidDraft('请指定已声明的凭据引用：' + key);
    return validate(setting, value);
  }
  throw new InvalidDraft('设置类型不符：' + key);
}

function storedValue(setting: Setting, value: SettingValue) {
  const version = setting.version ?? 1;
  return version === 1 ? value : { version, value };
}

function savedSetting(key: string, setting: Setting, saved: unknown) {
  if (saved === undefined) return;
  const { version, value } = saved && typeof saved === 'object' && 'version' in saved && 'value' in saved
    ? saved : { version: 1, value: saved };
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1 ||
      (typeof value !== 'string' && typeof value !== 'boolean' && typeof value !== 'number')) {
    throw new InvalidDraft('已保存的设置无效：' + key);
  }
  const current = setting.version ?? 1;
  if (version > current) throw new InvalidDraft(`已保存的设置版本较新：${key}（${version} > ${current}）`);
  return { version, value };
}

interface Preferences {
  get(key: string): unknown;
  save(key: string, value: ReturnType<typeof storedValue>): void;
  remove(key: string): void;
}

function readValue(key: string, setting: Setting, preferences: Preferences) {
  const record = savedSetting(key, setting, preferences.get(key));
  if (!record) return setting.default;
  const { version, value } = record;
  const current = setting.version ?? 1;
  if (version === current) return checked(key, setting, value);
  const migrate = setting.migrate;
  if (!migrate) throw new InvalidDraft(`缺少设置迁移规则：${key}（${version} → ${current}）`);
  const converted = runRule('设置迁移', `${key}（${version} → ${current}）`, () => migrate(value, version));
  const migrated = checked(key, setting, converted);
  preferences.save(key, storedValue(setting, migrated));
  return migrated;
}

type LocalSettings = { product: string; directory: string };

export interface SettingsModule extends ProductModule {
  readLocal(key: string, context: LocalContext & { host: 'desktop' | 'server'; page: string }): string | number | boolean;
}

function localStorage({ product, directory }: LocalSettings) {
  const { uid, username, homedir } = userInfo();
  const owner = JSON.stringify([hostname(), uid, username, homedir, product]);
  const id = createHash('sha256').update(owner).digest('hex');
  return { directory, file: 'settings-' + id + '.sqlite' };
}

function localPreferences(db: DatabaseSync, scope: Setting['scope']): Preferences {
  return {
    get(key) {
      const row = db.prepare('SELECT value FROM preferences WHERE scope = ? AND key = ?').get(scope, key);
      return row && JSON.parse(String(row.value));
    },
    save(key, value) {
      db.prepare('INSERT OR REPLACE INTO preferences (scope, key, value) VALUES (?, ?, ?)')
        .run(scope, key, JSON.stringify(value));
    },
    remove(key) {
      db.prepare('DELETE FROM preferences WHERE scope = ? AND key = ?').run(scope, key);
    },
  };
}

function localTransaction<T>(local: ReturnType<typeof localStorage>, context: LocalContext,
  scope: Setting['scope'], run: (preferences: Preferences) => T) {
  let db: DatabaseSync | undefined;
  try {
    const directory = localDirectory(local.directory, context, '本机设置');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = join(directory, local.file);
    for (const path of [file, file + '-journal', file + '-wal', file + '-shm']) {
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new InvalidDraft('请检查本机设置文件');
    }
    db = new DatabaseSync(file);
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL');
    db.exec('CREATE TABLE IF NOT EXISTS preferences (scope TEXT, key TEXT, value TEXT NOT NULL, PRIMARY KEY (scope, key))');
    db.exec('BEGIN IMMEDIATE');
    const result = run(localPreferences(db, scope));
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (error instanceof InvalidDraft) throw error;
    throw new InvalidDraft('本机设置不可用，请检查目录和权限后重试');
  } finally { db?.close(); }
}

export function createSettingsModule({ settings, local }: {
  settings: Readonly<Record<string, Setting>>;
  local?: LocalSettings;
}): SettingsModule {
  const declarations = new Map<string, Setting>();
  for (const [key, setting] of Object.entries(settings)) {
    if (!validName(key)) throw new Error('设置名称无效');
    if (!['data', 'local', 'desktop', 'server'].includes(setting?.scope)) throw new Error('设置范围无效：' + key);
    if (setting.scope !== 'data' && (!validName(local?.directory) || !validName(local?.product))) {
      throw new Error('请指定本机设置目录和产品标识');
    }
    if (setting.validate !== undefined && typeof setting.validate !== 'function') throw new Error('设置校验无效：' + key);
    if (setting.version !== undefined && (!Number.isSafeInteger(setting.version) || setting.version < 1)) {
      throw new Error('设置版本须为正整数：' + key);
    }
    if (setting.migrate !== undefined && (typeof setting.migrate !== 'function' || (setting.version ?? 1) < 2)) {
      throw new Error('设置迁移须提供转换函数和大于 1 的目标版本：' + key);
    }
    if (setting.type === 'credentialRef') {
      if (!Array.isArray(setting.refs) || !setting.refs.every(validName)) throw new Error('凭据引用无效：' + key);
      declarations.set(key, { ...setting, refs: [...setting.refs] });
    } else declarations.set(key, { ...setting });
    checked(key, setting, setting.default);
  }

  const storage = local && localStorage(local);

  function declared(input: unknown, host: ActionContext['host']) {
    if (input && typeof input === 'object' && 'key' in input && typeof input.key === 'string') {
      const setting = declarations.get(input.key);
      if (setting) {
        if (!appliesTo(setting.scope, host)) {
          throw new InvalidDraft('此设置不适用于当前运行端：' + input.key);
        }
        return { key: input.key, setting, value: 'value' in input ? input.value : undefined };
      }
    }
    throw new InvalidDraft('请指定已声明的设置');
  }

  function transaction<T>(scope: Setting['scope'], context: ActionContext, run: (preferences: Preferences) => T) {
    if (scope !== 'data') return localTransaction(storage!, context, scope, run);
    return context.transaction(use => {
      const preferences = use(Preference);
      return run({
        get: key => preferences.get({ key })[0]?.value,
        save: (key, value) => preferences.upsert(['key'], { key, value }),
        remove: key => preferences.remove({ key }),
      });
    });
  }

  function reset(scope: Setting['scope'], context: ActionContext) {
    if (!appliesTo(scope, context.host)) throw new InvalidDraft('此设置范围不适用于当前运行端');
    const selected = [...declarations].filter(([, setting]) => setting.scope === scope);
    if (!selected.length) return 0;
    return transaction(scope, context, preferences => {
      let removed = 0;
      for (const [key, setting] of selected) {
        if (savedSetting(key, setting, preferences.get(key))) {
          preferences.remove(key);
          removed++;
        }
      }
      return removed;
    });
  }

  return {
    id: 'settings',
    models: [Preference],
    management: ['get', 'set', 'resetData', 'resetLocal', 'resetDesktop', 'resetServer'],
    operations: {},
    readLocal(key, context) {
      if (!validName(context?.directory) || !validName(context?.page) ||
          (context.host !== 'desktop' && context.host !== 'server')) throw new InvalidDraft('请指定运行端、资料目录和产品页面');
      const { setting } = declared({ key }, context.host);
      if (setting.scope === 'data') throw new InvalidDraft('请在打开资料目录后读取随资料设置');
      return localTransaction(storage!, context, setting.scope, preferences => readValue(key, setting, preferences));
    },
    actions: {
      resetData: (_, context) => reset('data', context),
      resetLocal: (_, context) => reset('local', context),
      resetDesktop: (_, context) => reset('desktop', context),
      resetServer: (_, context) => reset('server', context),
      get(input, context) {
        const { key, setting } = declared(input, context.host);
        return transaction(setting.scope, context, preferences => readValue(key, setting, preferences));
      },
      set(input, context) {
        const { key, setting, value } = declared(input, context.host);
        const valid = checked(key, setting, value);
        return transaction(setting.scope, context, preferences => {
          savedSetting(key, setting, preferences.get(key));
          preferences.save(key, storedValue(setting, valid));
          return valid;
        });
      },
    },
  };
}
