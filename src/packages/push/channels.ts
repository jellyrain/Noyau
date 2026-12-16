import { defineModel, InvalidDraft, type ActionContext, type Saved, type UseModel } from '@rain-noyau/extension-contract';
import type { ChannelAvailability, PushChannel, PushMessage } from './index';

export type ChannelSettings = { channel: string; target: PushMessage['target']; enabled: boolean };
export type ChannelStatus = { channel: string; target?: PushMessage['target']; enabled: boolean; availability: ChannelAvailability };

export const Settings = defineModel('channel', { channel: '', target: '', enabled: false }, { unique: [['channel']] });

export function encodeTarget(target: PushMessage['target']) {
  return JSON.stringify(target, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
}

export function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export async function availabilityOf(channel: PushChannel, signal: AbortSignal, probe = false): Promise<ChannelAvailability> {
  try {
    const check = probe ? channel.testConnection : channel.availability;
    if (!check) return { available: false, reason: '渠道未提供连接测试' };
    const result = await check.call(channel, signal);
    if (result?.available === true) return { available: true };
    if (result?.available === false && hasText(result.reason)) {
      return { available: false, reason: result.reason };
    }
    return { available: false, reason: '渠道未报告可用性' };
  } catch (error) {
    if (probe) return { available: false, reason: '连接测试失败' };
    return { available: false, reason: error instanceof Error && error.message || '渠道可用性检查失败' };
  }
}

export function fields(input: unknown, keys: string[]) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !keys.includes(key))) throw new InvalidDraft('无效的渠道配置');
  return input as Record<string, unknown>;
}

export type StoredSettings = Saved<typeof Settings.defaults>;

function settings(row: StoredSettings): ChannelSettings {
  return { channel: row.channel, target: JSON.parse(row.target), enabled: row.enabled };
}

export function channelManagement(registered: ReadonlyMap<string, PushChannel>,
  onChange?: (use: UseModel, row: StoredSettings) => void) {
  function configure(input: unknown, use: UseModel) {
    const { channel, target } = fields(input, ['channel', 'target']);
    if (!hasText(channel) || !registered.has(channel)) throw new InvalidDraft('请指定已注册的推送渠道');
    if (!hasText(target) && !(target && typeof target === 'object' && !Array.isArray(target))) {
      throw new InvalidDraft('请指定接收目标');
    }
    const reason = registered.get(channel)?.validateTarget?.(target as PushMessage['target']);
    if (reason) throw new InvalidDraft(reason);
    const encoded = encodeTarget(target as PushMessage['target']);
    const { record } = use(Settings).upsert(['channel'], { channel, target: encoded });
    onChange?.(use, record);
    return settings(record);
  }

  function setEnabled(input: unknown, use: UseModel) {
    const { channel, enabled } = fields(input, ['channel', 'enabled']);
    if (!hasText(channel) || typeof enabled !== 'boolean') throw new InvalidDraft('请指定渠道和启用状态');
    const [row] = use(Settings).get({ channel });
    if (!row) throw new InvalidDraft('请先配置渠道');
    use(Settings).update({ channel }, { enabled });
    onChange?.(use, { ...row, enabled });
    return { ...settings(row), enabled };
  }

  async function channels(_: unknown, { transaction, signal }: ActionContext): Promise<ChannelStatus[]> {
    const rows = await transaction(use => use(Settings).get({}));
    const saved = new Map(rows.map(row => [row.channel, settings(row)]));
    const ids = new Set([...registered.keys(), ...saved.keys()]);
    return Promise.all(Array.from(ids, async channel => {
      const config = saved.get(channel);
      const selected = registered.get(channel);
      const reason = !config ? '请先配置渠道' : !config.enabled ? '渠道已停用' : '当前运行端未注册此渠道';
      const availability: ChannelAvailability = selected && config?.enabled
        ? await availabilityOf(selected, signal)
        : { available: false, reason };
      return { channel, enabled: false, ...config, availability };
    }));
  }

  async function testConnection(input: unknown, { transaction, signal }: ActionContext): Promise<ChannelAvailability> {
    const { channel } = fields(input, ['channel']);
    if (!hasText(channel)) throw new InvalidDraft('请指定渠道');
    const selected = registered.get(channel);
    if (!selected) return { available: false, reason: '当前运行端未注册此渠道' };
    const [config] = await transaction(use => use(Settings).get({ channel }));
    if (!config?.enabled) return { available: false, reason: config ? '渠道已停用' : '请先配置渠道' };
    const availability = await availabilityOf(selected, signal);
    if (!availability.available) return availability;
    if (!await transaction(use => use(Settings).count(config))) {
      return { available: false, reason: '渠道配置已变更，请重新核对' };
    }
    return availabilityOf(selected, signal, true);
  }

  return { configure, setEnabled, channels, testConnection };
}
