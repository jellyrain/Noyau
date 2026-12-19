import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defineModel, InvalidDraft, json, type ActionContext, type ProductModule } from '@rain-noyau/extension-contract';
import { localDirectory, type LocalContext } from './local-directory';

const Preference = defineModel('preference', { key: '', value: json('') }, { unique: [['key']] });

type Declaration<T> = {
  scope: 'data' | 'local' | 'desktop' | 'server';
  default: T;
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

function checked(key: string, setting: Setting, value: unknown) {
  function validate<T>(declaration: Declaration<T>, item: T) {
    const reason = declaration.validate?.(item);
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

function localValue(local: ReturnType<typeof localStorage>, context: LocalContext, scope: Setting['scope'], key: string,
  value?: string | number | boolean): unknown {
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
    if (value === undefined) {
      const row = db.prepare('SELECT value FROM preferences WHERE scope = ? AND key = ?').get(scope, key);
      return row && JSON.parse(String(row.value));
    }
    db.prepare('INSERT OR REPLACE INTO preferences (scope, key, value) VALUES (?, ?, ?)').run(scope, key, JSON.stringify(value));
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
        if (setting.scope !== 'data' && setting.scope !== 'local' && setting.scope !== host) {
          throw new InvalidDraft('此设置不适用于当前运行端：' + input.key);
        }
        return { key: input.key, setting, value: 'value' in input ? input.value : undefined };
      }
    }
    throw new InvalidDraft('请指定已声明的设置');
  }

  function readLocalValue(key: string, setting: Setting, context: LocalContext) {
    if (setting.scope === 'data') throw new InvalidDraft('请在打开资料目录后读取随资料设置');
    const saved = localValue(storage!, context, setting.scope, key);
    return saved === undefined ? setting.default : checked(key, setting, saved);
  }

  return {
    id: 'settings',
    models: [Preference],
    management: ['get', 'set'],
    operations: {},
    readLocal(key, context) {
      if (!validName(context?.directory) || !validName(context?.page) ||
          (context.host !== 'desktop' && context.host !== 'server')) throw new InvalidDraft('请指定运行端、资料目录和产品页面');
      return readLocalValue(key, declared({ key }, context.host).setting, context);
    },
    actions: {
      get(input, context) {
        const { key, setting } = declared(input, context.host);
        if (setting.scope !== 'data') return readLocalValue(key, setting, context);
        return context.transaction(use => {
          const saved = use(Preference).get({ key })[0];
          return saved ? checked(key, setting, saved.value) : setting.default;
        });
      },
      set(input, context) {
        const { key, setting, value } = declared(input, context.host);
        const valid = checked(key, setting, value);
        if (setting.scope !== 'data') {
          localValue(storage!, context, setting.scope, key, valid);
          return valid;
        }
        return context.transaction(use => use(Preference).upsert(['key'], { key, value: valid }).record.value);
      },
    },
  };
}
