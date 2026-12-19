import { defineModel, InvalidDraft, json, type ProductModule } from '@rain-noyau/extension-contract';

const Preference = defineModel('preference', { key: '', value: json('') }, { unique: [['key']] });

type Declaration<T> = {
  scope: 'data';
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

export function createSettingsModule({ settings }: { settings: Readonly<Record<string, Setting>> }): ProductModule {
  const declarations = new Map<string, Setting>();
  for (const [key, setting] of Object.entries(settings)) {
    if (!validName(key)) throw new Error('设置名称无效');
    if (setting?.scope !== 'data') throw new Error('设置范围无效：' + key);
    if (setting.validate !== undefined && typeof setting.validate !== 'function') throw new Error('设置校验无效：' + key);
    if (setting.type === 'credentialRef') {
      if (!Array.isArray(setting.refs) || !setting.refs.every(validName)) throw new Error('凭据引用无效：' + key);
      declarations.set(key, { ...setting, refs: [...setting.refs] });
    } else declarations.set(key, { ...setting });
    checked(key, setting, setting.default);
  }

  function declared(input: unknown) {
    if (input && typeof input === 'object' && 'key' in input && typeof input.key === 'string') {
      const setting = declarations.get(input.key);
      if (setting) return { key: input.key, setting, value: 'value' in input ? input.value : undefined };
    }
    throw new InvalidDraft('请指定已声明的设置');
  }

  return {
    id: 'settings',
    models: [Preference],
    management: ['get', 'set'],
    operations: {
      get(input, use) {
        const { key, setting } = declared(input);
        const saved = use(Preference).get({ key })[0];
        return saved ? checked(key, setting, saved.value) : setting.default;
      },
      set(input, use) {
        const { key, setting, value } = declared(input);
        return use(Preference).upsert(['key'], { key, value: checked(key, setting, value) }).record.value;
      },
    },
  };
}
