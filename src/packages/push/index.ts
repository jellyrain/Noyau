import { createHash } from 'node:crypto';
import {
  defineModel, InvalidDraft, type ActionContext, type Json, type ModuleRuntime, type ProductModule, type Saved, type UseModel,
} from '@rain-noyau/extension-contract';
import { Settings, type StoredSettings, availabilityOf, channelManagement, encodeTarget, fields, hasText } from './channels';

export type { ChannelSettings, ChannelStatus } from './channels';
export type PushMessage = { target: string | { [key: string]: Json }; message: string };
export type PushRequest = PushMessage & { channel: string };
export type ChannelResult =
  | { status: 'accepted'; receipt: string }
  | { status: 'failed'; reason: string; retryable?: boolean }
  | { status: 'unconfirmed'; reason: string };
export type ChannelAvailability = { available: true } | { available: false; reason: string };

export interface PushChannel {
  readonly id: string;
  readonly deduplicates?: boolean;
  validateTarget?(target: PushMessage['target']): string | undefined;
  testConnection?(signal: AbortSignal): ChannelAvailability | Promise<ChannelAvailability>;
  availability(signal: AbortSignal): ChannelAvailability | Promise<ChannelAvailability>;
  send(input: PushMessage, signal: AbortSignal, reminderId?: string): ChannelResult | Promise<ChannelResult>;
}

export type ReliablePushRequest = PushRequest & { dedupKey: string };
export type PushResult = ChannelResult | { status: 'unavailable' | 'skipped'; reason: string } | { status: 'pending'; reason?: string };
export type PushRecord = { id: string; channel: string; target: PushMessage['target']; dedupKey?: string; attempts?: number; result: PushResult };

const Deliveries = defineModel('delivery', { channel: '', target: '', result: '' });

const Reminders = defineModel('reminder', {
  channel: '', target: '', dedupKey: '', message: '', result: '', pending: true,
  digest: '', hidden: false, attempts: 0,
});

type Reminder = Saved<typeof Reminders.defaults>;

const maxAttempts = 3;
const availabilityCheckMs = 1_000;

function reminder(row: Reminder): PushRecord {
  return { ...record(row), dedupKey: row.dedupKey, attempts: row.attempts };
}

export function pushHistoryFields(tags: readonly string[]) {
  const delivery = { channel: tags, target: tags, result: tags };
  return {
    'push:delivery': delivery,
    'push:reminder': { ...delivery, dedupKey: tags, digest: tags, hidden: tags, attempts: tags },
  };
}

function restoreHistory(use: UseModel) {
  const reminders = use(Reminders);
  for (const row of reminders.get({})) {
    const { result } = reminder(row);
    const history = result.status === 'pending'
      ? { status: 'skipped', reason: ['从备份恢复，已跳过旧提醒', result.reason].filter(Boolean).join('。') }
      : result;
    reminders.update({ $ref: row.$ref }, { result: JSON.stringify(history), pending: false, message: '' });
  }
}

export function registerPush(use: UseModel, input: ReliablePushRequest): PushRecord {
  if (!use.registerPush) throw new InvalidDraft('请先启用可靠推送');
  return use.registerPush(input) as PushRecord;
}

function record(row: Saved<typeof Deliveries.defaults>): PushRecord {
  return { id: row.$ref, channel: row.channel, target: JSON.parse(row.target), result: JSON.parse(row.result) };
}

function request(input: unknown): PushRequest {
  if (!input || typeof input !== 'object' || !('channel' in input) || typeof input.channel !== 'string' ||
      !('message' in input) || typeof input.message !== 'string' || !('target' in input) ||
      !(typeof input.target === 'string' || (input.target && typeof input.target === 'object' && !Array.isArray(input.target)))) {
    throw new InvalidDraft('推送需要渠道标识、目标和消息文本');
  }
  return { channel: input.channel, target: input.target as PushMessage['target'], message: input.message };
}

async function deliver(channel: PushChannel, input: PushMessage, signal: AbortSignal, reminderId?: string): Promise<ChannelResult> {
  try {
    const result = await channel.send(input, signal, reminderId);
    if (result?.status === 'accepted' && hasText(result.receipt)) {
      return { status: 'accepted', receipt: result.receipt };
    }
    if ((result?.status === 'failed' || result?.status === 'unconfirmed') && hasText(result.reason)) {
      if (result.status === 'failed' && result.retryable === true) {
        return { status: 'failed', reason: result.reason, retryable: true };
      }
      return { status: result.status, reason: result.reason };
    }
    return { status: 'unconfirmed', reason: '未取得可核对的渠道回执' };
  } catch (error) {
    return { status: 'unconfirmed', reason: error instanceof Error && error.message || '未取得渠道回执' };
  }
}

function skipReason(config: StoredSettings | undefined, target: string) {
  if (!config) return '渠道尚未配置';
  if (!config.enabled) return '渠道已停用';
  if (config.target !== target) return '渠道的接收目标已变更';
}

function skipReminder(use: UseModel, row: Reminder, reason: string) {
  const result = reminder(row).result.status === 'pending' ? JSON.stringify({ status: 'skipped', reason }) : row.result;
  use(Reminders).update({ $ref: row.$ref, pending: true, result: row.result }, { result, pending: false });
}

function skipOldTargets(use: UseModel, config: StoredSettings) {
  for (const row of use(Reminders).get({ channel: config.channel, pending: true })) {
    const reason = skipReason(config, row.target);
    if (reason) skipReminder(use, row, reason);
  }
}

async function sendReminder(row: Reminder, channel: PushChannel | undefined, { signal, transaction }: ModuleRuntime, managed: boolean) {
  const uncertain = reminder(row).result.status === 'unconfirmed';
  if (uncertain && channel?.deduplicates !== true) return;
  if (managed) {
    const skipped = await transaction(use => {
      const reason = skipReason(use(Settings).get({ channel: row.channel })[0], row.target);
      if (reason) skipReminder(use, row, reason);
      return reason;
    });
    if (skipped) return;
  }
  const availability = channel && await availabilityOf(channel, signal);
  if (signal.aborted) return;
  const where = { $ref: row.$ref, pending: true, result: row.result, attempts: row.attempts };
  if (!channel || !availability?.available) {
    const reason = availability && !availability.available ? availability.reason : '当前运行端未注册此渠道';
    const result = JSON.stringify({ status: 'pending', reason });
    if (!uncertain && row.result !== result) await transaction(use => use(Reminders).update(where, { result }));
    return channel ? availabilityCheckMs : undefined;
  }

  const result = JSON.stringify({ status: 'unconfirmed', reason: '尚未记录渠道回执' });
  const attempts = row.attempts + 1;
  const canRepeat = attempts < maxAttempts && channel.deduplicates === true;
  const claimed = await transaction(use => signal.aborted ? 0 :
    use(Reminders).update(where, { pending: canRepeat, result, attempts }));
  if (!claimed) return;
  const sending = { $ref: row.$ref, result, attempts, message: row.message };
  if (signal.aborted) {
    await transaction(use => use(Reminders).update(sending, { pending: true, result: row.result, attempts: row.attempts }));
    return;
  }

  const receipt = await deliver(channel, { target: JSON.parse(row.target), message: JSON.parse(row.message) }, signal, row.$ref);
  const temporary = receipt.status === 'failed' && receipt.retryable === true;
  const retry = (temporary && attempts < maxAttempts) || (receipt.status === 'unconfirmed' && canRepeat);
  let outcome: PushResult = receipt;
  if (receipt.status === 'failed' && uncertain) outcome = { status: 'unconfirmed', reason: receipt.reason };
  else if (temporary && retry) outcome = { status: 'pending', reason: receipt.reason };
  await transaction(use => use(Reminders).update(sending, { pending: retry, result: JSON.stringify(outcome) }));
  if (retry) return attempts * 250;
}

async function sendPending(channels: ReadonlyMap<string, PushChannel>, runtime: ModuleRuntime, managed: boolean) {
  const { signal, transaction } = runtime;
  let worker = Promise.resolve();
  let timer: NodeJS.Timeout | undefined;
  let deadlines = new Map<string, number>();

  function enqueue() {
    worker = worker.then(checkPending).catch(error => console.error('待发消息处理失败', error));
    return worker;
  }

  async function checkPending() {
    clearTimeout(timer);
    if (signal.aborted) return;
    const pending = await transaction(use => use(Reminders).get({ pending: true }));
    const waiting = new Map<string, number>();
    let next = Infinity;
    for (const row of pending) {
      if (signal.aborted) return;
      let deadline = deadlines.get(row.$ref) ?? 0;
      if (deadline <= performance.now()) {
        const delay = await sendReminder(row, channels.get(row.channel), runtime, managed);
        if (!delay) continue;
        deadline = performance.now() + delay;
      }
      waiting.set(row.$ref, deadline);
      next = Math.min(next, deadline);
    }
    deadlines = waiting;
    if (waiting.size && !signal.aborted) timer = setTimeout(enqueue, Math.max(1, next - performance.now()));
  }

  try {
    for await (const _ of runtime.changes()) await enqueue();
  } finally {
    clearTimeout(timer);
    await worker;
  }
}

export function createPushModule(channels: readonly PushChannel[], { reliable = false, managed = false } = {}): ProductModule {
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
  const { configure, setEnabled, channels: status, testConnection } =
    channelManagement(registered, reliable ? skipOldTargets : undefined);

  async function send(input: unknown, { signal, transaction }: ActionContext, test = false) {
    const data = test ? fields(input, ['channel', 'message']) : request(input);
    const { channel, message } = data;
    if (!hasText(channel) || typeof message !== 'string') throw new InvalidDraft('请指定渠道和消息文本');
    const selected = registered.get(channel);
    if (!selected) throw new InvalidDraft('未注册的推送渠道：' + channel);
    const config = managed ? await transaction(use => {
      const [row] = use(Settings).get({ channel });
      if (!row) throw new InvalidDraft('请先配置渠道');
      if (!test && row.target !== encodeTarget(data.target as PushMessage['target'])) {
        throw new InvalidDraft('发送目标与渠道配置不符');
      }
      return row;
    }) : undefined;
    const target: PushMessage['target'] = config ? JSON.parse(config.target) : data.target as PushMessage['target'];
    const availability: ChannelAvailability = config && !config.enabled
      ? { available: false, reason: '渠道已停用' }
      : await availabilityOf(selected, signal);
    const initial: PushResult = availability.available
      ? { status: 'unconfirmed', reason: '尚未记录渠道回执' }
      : { status: 'unavailable', reason: availability.reason };
    const saved = await transaction(use => {
      const result: PushResult = config && !use(Settings).count(config)
        ? { status: 'unavailable', reason: '渠道配置已变更，请重新核对' }
        : initial;
      return use(Deliveries).create({ channel, target: JSON.stringify(target), result: JSON.stringify(result) });
    });
    const attempt = record(saved);
    if (attempt.result.status === 'unavailable') return attempt;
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
  }

  return {
    id: 'push',
    management: managed
      ? ['clearHistory', 'configure', 'setEnabled', 'channels', 'testConnection', 'testSend', 'send']
      : ['clearHistory'],
    models: [Deliveries, ...(reliable ? [Reminders] : []), ...(managed ? [Settings] : [])],
    background: reliable ? runtime => sendPending(registered, runtime, managed) : undefined,
    afterRestore: reliable ? restoreHistory : undefined,
    registerPush: reliable ? (input, use) => {
      const { channel, target, message } = request(input);
      if (!input || typeof input !== 'object' || !('dedupKey' in input) || !hasText(input.dedupKey) ||
          /[\p{Surrogate}\u0000]/u.test(input.dedupKey)) throw new InvalidDraft('无效的推送去重键');
      const key = { channel, target: encodeTarget(target), dedupKey: input.dedupKey };
      const reminders = use(Reminders);
      const [existing] = reminders.get(key);
      const text = JSON.stringify(message);
      const digest = createHash('sha256').update(text).digest('hex');
      if (existing) {
        if (existing.digest !== digest) throw new InvalidDraft('推送去重键已对应另一条消息');
        return reminder(existing);
      }
      if (!registered.has(channel)) throw new InvalidDraft('未注册的推送渠道：' + channel);
      const reason = managed && skipReason(use(Settings).get({ channel })[0], key.target);
      const result = JSON.stringify(reason ? { status: 'skipped', reason } : { status: 'pending' });
      return reminder(reminders.create({ ...key, digest, message: text, result, pending: !reason }));
    } : undefined,
    operations: {
      ...managed && { configure, setEnabled },
      list(input, use) {
        const { channel, target } = fields(input ?? {}, ['channel', 'target']);
        if (channel !== undefined && !hasText(channel)) throw new InvalidDraft('无效的渠道标识');
        const filter = channel === undefined ? {} : { channel };
        const deliveries = use(Deliveries).get(filter).map(record);
        const records = reliable ? deliveries.concat(use(Reminders).get({ ...filter, hidden: false }).map(reminder)) : deliveries;
        if (target === undefined) return records;
        const encoded = encodeTarget(target as PushMessage['target']);
        return records.filter(item => encodeTarget(item.target) === encoded);
      },
      clearHistory(_, use) {
        let count = 0;
        const deliveries = use(Deliveries);
        for (const item of deliveries.get({})) {
          if (record(item).result.status !== 'unconfirmed') count += deliveries.remove({ $ref: item.$ref });
        }
        if (reliable) {
          const reminders = use(Reminders);
          for (const item of reminders.get({ hidden: false, pending: false })) {
            if (reminder(item).result.status === 'unconfirmed') continue;
            count += reminders.update({ $ref: item.$ref }, { message: '', hidden: true });
          }
        }
        return count;
      },
    },
    actions: {
      ...managed && { channels: status, testConnection, testSend: (input, context) => send(input, context, true) },
      send,
    },
  };
}
