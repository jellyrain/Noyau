import { defineModel, InvalidDraft, type Json, type ProductModule, type Saved } from '@rain-noyau/extension-contract';

export type PushMessage = { target: string | { [key: string]: Json }; message: string };
export type PushRequest = PushMessage & { channel: string };
export type ChannelResult =
  | { status: 'accepted'; receipt: string }
  | { status: 'failed' | 'unconfirmed'; reason: string };
export type ChannelAvailability = { available: true } | { available: false; reason: string };

export interface PushChannel {
  readonly id: string;
  availability(signal: AbortSignal): ChannelAvailability | Promise<ChannelAvailability>;
  send(input: PushMessage, signal: AbortSignal): ChannelResult | Promise<ChannelResult>;
}

export type PushResult = ChannelResult | { status: 'unavailable'; reason: string };
export type PushRecord = { id: string; channel: string; target: PushMessage['target']; result: PushResult };

const Deliveries = defineModel('delivery', { channel: '', target: '', result: '' });

function record(row: Saved<typeof Deliveries.defaults>): PushRecord {
  return { id: row.$ref, channel: row.channel, target: JSON.parse(row.target), result: JSON.parse(row.result) };
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function request(input: unknown): PushRequest {
  if (!input || typeof input !== 'object' || !('channel' in input) || typeof input.channel !== 'string' ||
      !('message' in input) || typeof input.message !== 'string' || !('target' in input) ||
      !(typeof input.target === 'string' || (input.target && typeof input.target === 'object' && !Array.isArray(input.target)))) {
    throw new InvalidDraft('推送需要渠道标识、目标和消息文本');
  }
  return { channel: input.channel, target: input.target as PushMessage['target'], message: input.message };
}

async function availabilityOf(channel: PushChannel, signal: AbortSignal): Promise<ChannelAvailability> {
  try {
    const result = await channel.availability(signal);
    if (result?.available === true) return { available: true };
    if (result?.available === false && hasText(result.reason)) {
      return { available: false, reason: result.reason };
    }
    return { available: false, reason: '渠道未报告可用性' };
  } catch (error) {
    return { available: false, reason: error instanceof Error && error.message || '渠道可用性检查失败' };
  }
}

async function deliver(channel: PushChannel, input: PushMessage, signal: AbortSignal): Promise<ChannelResult> {
  try {
    const result = await channel.send(input, signal);
    if (result?.status === 'accepted' && hasText(result.receipt)) {
      return { status: 'accepted', receipt: result.receipt };
    }
    if ((result?.status === 'failed' || result?.status === 'unconfirmed') && hasText(result.reason)) {
      return { status: result.status, reason: result.reason };
    }
    return { status: 'unconfirmed', reason: '未取得可核对的渠道回执' };
  } catch (error) {
    return { status: 'unconfirmed', reason: error instanceof Error && error.message || '未取得渠道回执' };
  }
}

export function createPushModule(channels: readonly PushChannel[]): ProductModule {
  const registered = new Map<string, PushChannel>();
  for (const channel of channels) {
    if (!hasText(channel.id) || /[\p{Surrogate}\u0000]/u.test(channel.id) || registered.has(channel.id)) {
      throw new Error('无效或重复的推送渠道标识：' + channel.id);
    }
    if (typeof channel.availability !== 'function' || typeof channel.send !== 'function') {
      throw new Error('推送渠道需要可用性检查和发送方法：' + channel.id);
    }
    registered.set(channel.id, channel);
  }
  return {
    id: 'push',
    models: [Deliveries],
    operations: {
      list(_, use) { return use(Deliveries).get({}).map(record); },
    },
    actions: {
      async send(input, { signal, transaction }) {
        const { channel, target, message } = request(input);
        const selected = registered.get(channel);
        if (!selected) throw new InvalidDraft('未注册的推送渠道：' + channel);
        const availability = await availabilityOf(selected, signal);
        const initial: PushResult = availability.available
          ? { status: 'unconfirmed', reason: '尚未记录渠道回执' }
          : { status: 'unavailable', reason: availability.reason };
        const saved = await transaction(use => use(Deliveries).create({
          channel, target: JSON.stringify(target), result: JSON.stringify(initial),
        }));
        if (!availability.available) return record(saved);
        const result: ChannelResult = signal.aborted
          ? { status: 'failed', reason: '运行端正在退出，发送已取消' }
          : await deliver(selected, { target, message }, signal);
        return transaction(use => {
          const changes = { result: JSON.stringify(result) };
          if (!use(Deliveries).update(saved, changes)) {
            throw new Error('发送期间资料目录已替换');
          }
          return record({ ...saved, ...changes });
        });
      },
    },
  };
}
