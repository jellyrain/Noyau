import { defineModel, InvalidDraft, type ActionContext, type Saved, type UseModel } from '@rain-noyau/extension-contract';
import type { ChannelAvailability, PushChannel, PushCredential, PushMessage, PushOptions } from './index';

export type ChannelSettings = { channel: string; target: PushMessage['target']; credentialRef?: string; enabled: boolean };
export type ChannelStatus = Omit<ChannelSettings, 'target'> & {
  target?: PushMessage['target'];
  availability: ChannelAvailability;
};

export const Settings = defineModel('channel', { channel: '', target: '', credentialRef: '', enabled: false, targetVersion: 0 }, { unique: [['channel']] });

export function encodeTarget(target: PushMessage['target'], channel?: PushChannel) {
  return JSON.stringify(channel?.normalizeTarget?.(target) ?? target, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
}

export function sameTarget(channel: PushChannel | undefined, left: string, right: string) {
  return left === right || !!channel?.normalizeTarget &&
    encodeTarget(JSON.parse(left), channel) === encodeTarget(JSON.parse(right), channel);
}

export function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function publicDetail(text: string, credential?: PushCredential) {
  return credential && text.includes(credential.value) ? '渠道返回的信息包含凭据，已隐藏' : text;
}

export async function availabilityOf(channel: PushChannel, signal: AbortSignal,
  credential?: PushCredential, probe = false): Promise<ChannelAvailability> {
  try {
    const check = probe ? channel.testConnection : channel.availability;
    if (!check) return { available: false, reason: '渠道未提供连接测试' };
    const result = await check.call(channel, signal, credential);
    if (result?.available === true) return { available: true };
    if (result?.available === false && hasText(result.reason)) {
      return { available: false, reason: publicDetail(result.reason, credential) };
    }
    return { available: false, reason: '渠道未报告可用性' };
  } catch (error) {
    if (probe) return { available: false, reason: '连接测试失败' };
    return { available: false, reason: !credential && error instanceof Error && error.message || '渠道可用性检查失败' };
  }
}

export function fields(input: unknown, keys: string[]) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !keys.includes(key))) throw new InvalidDraft('无效的渠道配置');
  return input as Record<string, unknown>;
}

export type StoredSettings = Saved<typeof Settings.defaults>;

function settings(row: StoredSettings): ChannelSettings {
  return {
    channel: row.channel, target: JSON.parse(row.target), enabled: row.enabled,
    ...row.credentialRef && { credentialRef: row.credentialRef },
  };
}

export function channelManagement(registered: ReadonlyMap<string, PushChannel>, credentials: PushOptions['credentials'],
  onChange?: (use: UseModel, row: StoredSettings) => void) {
  async function prepare(channel: PushChannel, signal: AbortSignal, config?: StoredSettings):
    Promise<{ availability: ChannelAvailability; credential?: PushCredential }> {
    const unavailable = (reason: string) => ({ availability: { available: false as const, reason } });
    if (config && !config.enabled) return unavailable('渠道已停用');
    const ref = config?.credentialRef;
    if (!ref && !channel.credentialRefs) return { availability: await availabilityOf(channel, signal) };
    if (!ref || !channel.credentialRefs?.includes(ref)) return unavailable('请核对本端允许的渠道凭据引用');
    if (config) {
      const reason = channel.validateTarget?.(JSON.parse(config.target), ref);
      if (reason) return unavailable(reason);
    }
    if (!credentials) return unavailable('本端未配置凭据来源，请重新授权');
    try {
      const result = await credentials.resolve(ref);
      if (!result.available) return unavailable(result.reason);
      const credential = Object.freeze({ ref, value: result.value });
      return { availability: await availabilityOf(channel, signal, credential), credential };
    } catch {
      return unavailable('凭据来源不可用，请重新授权');
    }
  }

  function configure(input: unknown, use: UseModel) {
    const config = fields(input, ['channel', 'target', 'credentialRef', 'binding']);
    const { channel } = config;
    if (!hasText(channel)) throw new InvalidDraft('请指定渠道');
    const selected = registered.get(channel);
    if (!selected) throw new InvalidDraft('请指定已注册的推送渠道');
    let { target, credentialRef } = config;
    if ('binding' in config) {
      if (!selected.bindTarget || 'target' in config || 'credentialRef' in config) throw new InvalidDraft('无效的目标绑定请求');
      const result = selected.bindTarget(config.binding);
      if ('reason' in result) throw new InvalidDraft(result.reason);
      if ('preview' in result) return result.preview;
      ({ target, credentialRef } = result);
    }
    const permitted = selected.credentialRefs
      ? hasText(credentialRef) && selected.credentialRefs.includes(credentialRef)
      : credentialRef === undefined;
    if (!permitted) throw new InvalidDraft('请指定此渠道允许的凭据引用');
    if (!hasText(target) && !(target && typeof target === 'object' && !Array.isArray(target))) {
      throw new InvalidDraft('请指定接收目标');
    }
    const reason = selected.validateTarget?.(target as PushMessage['target'], hasText(credentialRef) ? credentialRef : undefined);
    if (reason) throw new InvalidDraft(reason);
    const encoded = encodeTarget(target as PushMessage['target']);
    const [previous] = use(Settings).get({ channel });
    const { record } = use(Settings).upsert(['channel'], {
      ...(previous && !sameTarget(selected, previous.target, encoded) && { targetVersion: previous.targetVersion + 1 }),
      channel, target: encoded, credentialRef: hasText(credentialRef) ? credentialRef : '',
    });
    onChange?.(use, record);
    return settings(record);
  }

  function setEnabled(input: unknown, use: UseModel) {
    const { channel, enabled } = fields(input, ['channel', 'enabled']);
    if (!hasText(channel) || typeof enabled !== 'boolean') throw new InvalidDraft('请指定渠道和启用状态');
    const [row] = use(Settings).get({ channel });
    if (!row) throw new InvalidDraft('请先配置渠道');
    const changes = { enabled, targetVersion: row.enabled && !enabled ? row.targetVersion + 1 : row.targetVersion };
    use(Settings).update({ channel }, changes);
    onChange?.(use, { ...row, ...changes });
    return { ...settings(row), enabled };
  }

  async function channels(_: unknown, { transaction, signal }: ActionContext): Promise<ChannelStatus[]> {
    const rows = await transaction(use => use(Settings).get({}));
    const saved = new Map(rows.map(row => [row.channel, row]));
    const ids = new Set([...registered.keys(), ...saved.keys()]);
    return Promise.all(Array.from(ids, async channel => {
      const config = saved.get(channel);
      const selected = registered.get(channel);
      const reason = !config ? '请先配置渠道' : !config.enabled ? '渠道已停用' : '当前运行端未注册此渠道';
      const availability: ChannelAvailability = selected && config?.enabled
        ? (await prepare(selected, signal, config)).availability
        : { available: false, reason };
      return { channel, enabled: false, ...config && settings(config), availability };
    }));
  }

  async function testConnection(input: unknown, { transaction, signal }: ActionContext): Promise<ChannelAvailability> {
    const { channel } = fields(input, ['channel']);
    if (!hasText(channel)) throw new InvalidDraft('请指定渠道');
    const selected = registered.get(channel);
    if (!selected) return { available: false, reason: '当前运行端未注册此渠道' };
    const [config] = await transaction(use => use(Settings).get({ channel }));
    if (!config?.enabled) return { available: false, reason: config ? '渠道已停用' : '请先配置渠道' };
    const { availability, credential } = await prepare(selected, signal, config);
    if (!availability.available) return availability;
    if (!await transaction(use => use(Settings).count(config))) {
      return { available: false, reason: '渠道配置已变更，请重新核对' };
    }
    return availabilityOf(selected, signal, credential, true);
  }

  return { configure, setEnabled, channels, testConnection, prepare };
}
