import { createHash } from 'node:crypto';
import {
  defineModel, InvalidDraft, nullable, type ActionContext, type Json, type ModuleRuntime, type ProductModule, type Saved, type UseModel,
} from '@rain-noyau/extension-contract';
import { Settings, type StoredSettings, availabilityOf, channelManagement, encodeTarget, fields, hasText, publicDetail, sameTarget } from './channels';

export type { ChannelSettings, ChannelStatus } from './channels';
export type PushMessage = { target: string | { [key: string]: Json }; message: string };
export type PushRequest = PushMessage & { channel: string };
export type ChannelResult =
  | { status: 'accepted'; receipt: string }
  | { status: 'failed'; reason: string; retryable?: boolean }
  | { status: 'unconfirmed'; reason: string };
export type ChannelAvailability = { available: true } | { available: false; reason: string };

export type PushCredential = { readonly ref: string; readonly value: string };
export interface PushOptions {
  reliable?: boolean;
  managed?: boolean;
  credentials?: {
    resolve(ref: string): Promise<{ available: true; value: string } | { available: false; reason: string }>;
  };
}

export type TargetBindingResult = { preview: Json } | { reason: string } | { target: PushMessage['target']; credentialRef?: string };

export interface PushChannel {
  readonly id: string;
  readonly credentialRefs?: readonly string[];
  readonly immediateOnly?: boolean;
  readonly deduplicates?: boolean;
  bindTarget?(input: unknown): TargetBindingResult;
  normalizeTarget?(target: PushMessage['target']): PushMessage['target'];
  validateTarget?(target: PushMessage['target'], credentialRef?: string): string | undefined;
  testConnection?(signal: AbortSignal, credential?: PushCredential): ChannelAvailability | Promise<ChannelAvailability>;
  availability(signal: AbortSignal, credential?: PushCredential): ChannelAvailability | Promise<ChannelAvailability>;
  send(input: PushMessage, signal: AbortSignal, reminderId?: string, credential?: PushCredential):
    ChannelResult | Promise<ChannelResult>;
}

export type ReliablePushRequest = PushRequest & { dedupKey: string };
export type PushResult = ChannelResult | { status: 'unavailable' | 'skipped'; reason: string } | { status: 'pending'; reason?: string };
export type PushRecord = { id: string; channel: string; target: PushMessage['target']; dedupKey?: string; attempts?: number; result: PushResult };
export type PushRetryResult = { retried: true; record: PushRecord } | { retried: false; reason: string };
export type PushAttempt = { attempt: number; startedAt: number | null; endedAt: number | null; result: ChannelResult };
export type PushDetail = { record: PushRecord; attempts: PushAttempt[] };

const Deliveries = defineModel('delivery', { channel: '', target: '', result: '' });

const Reminders = defineModel('reminder', {
  channel: '', target: '', dedupKey: '', message: '', result: '', pending: true,
  digest: '', hidden: false, attempts: 0,
});

const Attempts = defineModel('attempt', {
  reminderId: '', attempt: 0, startedAt: nullable(0), endedAt: nullable(0), result: '',
}, { unique: [['reminderId', 'attempt']] });

const FailedTargets = defineModel('failedTarget', { reminderId: '', targetVersion: 0 }, { unique: [['reminderId']] });
const Sources = defineModel('source', { reminderId: '', runId: '' }, { unique: [['reminderId']] });

function messagesForTask(input: unknown, use: UseModel) {
  const { runId } = fields(input, ['runId']);
  if (!hasText(runId)) throw new InvalidDraft('需要任务标识');
  return use(Sources).get({ runId }).map(row => row.reminderId);
}

type Reminder = Saved<typeof Reminders.defaults>;

const maxAttempts = 3;
const immediateOnlyReason = '此渠道仅支持即时发送';
const availabilityCheckMs = 1_000;

function reminder(row: Reminder): PushRecord {
  return { ...record(row), dedupKey: row.dedupKey, attempts: row.attempts };
}

function visibleReminder(input: unknown, use: UseModel) {
  const { id } = fields(input, ['id']);
  if (!hasText(id)) throw new InvalidDraft('请指定可靠推送的消息编号');
  const [row] = use(Reminders).get({ $ref: id, hidden: false });
  if (!row) throw new InvalidDraft('未找到可靠推送记录');
  return row;
}

function sourceTask(input: unknown, use: UseModel) {
  const row = visibleReminder(input, use);
  return use(Sources).get({ reminderId: row.$ref })[0]?.runId ?? null;
}

function previousFailure(row: Reminder) {
  if (row.attempts > 0 && !row.pending && JSON.parse(row.result).status === 'failed') {
    return { reminderId: row.$ref, attempt: row.attempts, startedAt: null, endedAt: null, result: row.result };
  }
}

function detail(input: unknown, use: UseModel): PushDetail {
  const row = visibleReminder(input, use);
  const attempts = use(Attempts).get({ reminderId: row.$ref }, { orderBy: { attempt: 'asc' } });
  const known = previousFailure(row);
  const history = known && (attempts.at(-1)?.attempt ?? 0) < known.attempt ? [...attempts, known] : attempts;
  return {
    record: reminder(row),
    attempts: history.map(({ attempt, startedAt, endedAt, result }) => ({ attempt, startedAt, endedAt, result: JSON.parse(result) })),
  };
}

export function pushHistoryFields(tags: readonly string[]) {
  const delivery = { channel: tags, target: tags, result: tags };
  return {
    'push:delivery': delivery,
    'push:reminder': { ...delivery, dedupKey: tags, digest: tags, hidden: tags, attempts: tags },
    'push:attempt': { reminderId: tags, attempt: tags, startedAt: tags, endedAt: tags, result: tags },
    'push:source': { reminderId: tags, runId: tags },
  };
}

function readHistory(value: Json | undefined): unknown {
  if (typeof value !== 'string') return;
  try { return JSON.parse(value); }
  catch { return; }
}

function validResult(result: PushResult) {
  switch (result.status) {
    case 'accepted': return hasText(result.receipt);
    case 'pending': return result.reason === undefined || hasText(result.reason);
    case 'failed': case 'unconfirmed': case 'skipped': case 'unavailable': return hasText(result.reason);
    default: return false;
  }
}

function restoredResult(value: Json | undefined, converted: boolean) {
  const result = readHistory(value) as PushResult;
  if (typeof result?.status !== 'string' || (converted && !validResult(result))) {
    throw new InvalidDraft('导出包中的发送结果无效');
  }
  return result;
}

function validTarget(target: unknown): target is PushMessage['target'] {
  return typeof target === 'string' || (!!target && typeof target === 'object' && !Array.isArray(target));
}

function checkDestination(fields: Record<string, Json>) {
  if (!hasText(fields.channel)) throw new InvalidDraft('转换后的推送记录缺少渠道');
  if (!validTarget(readHistory(fields.target))) throw new InvalidDraft('转换后的推送接收目标无效');
}

function restoredReminder(value: Json | undefined, converted = false) {
  const result = restoredResult(value, converted);
  const skipped = result.status === 'pending' || result.status === 'unconfirmed';
  const history = result.status === 'pending'
    ? { status: 'skipped', reason: ['从备份恢复，已跳过旧提醒', result.reason].filter(Boolean).join('。') }
    : result;
  return { skipped, history };
}

function restoreHistory(use: UseModel) {
  const reminders = use(Reminders);
  for (const row of reminders.get({})) {
    const { history } = restoredReminder(row.result);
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
      !('message' in input) || typeof input.message !== 'string' || !('target' in input) || !validTarget(input.target)) {
    throw new InvalidDraft('推送需要渠道标识、目标和消息文本');
  }
  return { channel: input.channel, target: input.target, message: input.message };
}

async function deliver(channel: PushChannel, input: PushMessage, signal: AbortSignal,
  reminderId?: string, credential?: PushCredential): Promise<ChannelResult> {
  try {
    const result = await channel.send(input, signal, reminderId, credential);
    if (result?.status === 'accepted' && hasText(result.receipt)) {
      return { status: 'accepted', receipt: publicDetail(result.receipt, credential) };
    }
    if ((result?.status === 'failed' || result?.status === 'unconfirmed') && hasText(result.reason)) {
      if (result.status === 'failed' && result.retryable === true) {
        return { status: 'failed', reason: publicDetail(result.reason, credential), retryable: true };
      }
      return { status: result.status, reason: publicDetail(result.reason, credential) };
    }
    return { status: 'unconfirmed', reason: '未取得可核对的渠道回执' };
  } catch (error) {
    return { status: 'unconfirmed', reason: !credential && error instanceof Error && error.message || '未取得渠道回执' };
  }
}

function skipReason(channel: PushChannel | undefined, config: StoredSettings | undefined, target: string) {
  if (!config) return '渠道尚未配置';
  if (!config.enabled) return '渠道已停用';
  if (!sameTarget(channel, config.target, target)) return '渠道的接收目标已变更';
}

function skipReminder(use: UseModel, row: Reminder, reason: string) {
  const result = reminder(row).result.status === 'pending' ? JSON.stringify({ status: 'skipped', reason }) : row.result;
  use(Reminders).update({ $ref: row.$ref, pending: true, result: row.result }, { result, pending: false });
}

function skipOldTargets(channel: PushChannel | undefined, use: UseModel, config: StoredSettings) {
  for (const row of use(Reminders).get({ channel: config.channel, pending: true })) {
    const reason = skipReason(channel, config, row.target);
    if (reason) skipReminder(use, row, reason);
  }
}

type PrepareChannel = ReturnType<typeof channelManagement>['prepare'];

async function sendReminder(row: Reminder, channel: PushChannel | undefined, runtime: ModuleRuntime,
  prepare?: PrepareChannel) {
  const { signal, transaction } = runtime;
  if (channel?.immediateOnly) {
    await transaction(use => skipReminder(use, row, immediateOnlyReason));
    return;
  }
  const uncertain = reminder(row).result.status === 'unconfirmed';
  if (uncertain && channel?.deduplicates !== true) return;
  const config = prepare && await transaction(use => {
    const [settings] = use(Settings).get({ channel: row.channel });
    const reason = skipReason(channel, settings, row.target);
    if (!reason) return settings;
    skipReminder(use, row, reason);
  });
  if (prepare && !config) return;
  const { availability, credential } = channel && prepare
    ? await prepare(channel, signal, config)
    : { availability: channel && await availabilityOf(channel, signal) };
  if (signal.aborted) return;
  const where = { $ref: row.$ref, pending: true, result: row.result, attempts: row.attempts };
  if (!channel || !availability?.available) {
    const reason = availability && !availability.available ? availability.reason : '当前运行端未注册此渠道';
    const result = JSON.stringify({ status: 'pending', reason });
    if (!uncertain && row.result !== result) await transaction(use => use(Reminders).update(where, { result }));
    return channel ? availabilityCheckMs : undefined;
  }

  const saved = await deliverReminder(row, channel, runtime, credential, config);
  if (saved?.pending) return saved.attempts * 250;
}

async function deliverReminder(row: Reminder, channel: PushChannel,
  { signal, transaction, shutdownSignal }: Pick<ModuleRuntime, 'signal' | 'transaction' | 'shutdownSignal'>,
  credential?: PushCredential, config?: StoredSettings) {
  const uncertain = reminder(row).result.status === 'unconfirmed';
  const result = JSON.stringify({ status: 'unconfirmed', reason: '尚未记录渠道回执' });
  const attempts = row.attempts + 1;
  const automatic = row.pending && attempts < maxAttempts;
  const canRepeat = automatic && channel.deduplicates === true;
  const attempt = await transaction(use => {
    if (signal.aborted || (config && !use(Settings).count(config))) return;
    if (!use(Reminders).update(row, { pending: canRepeat, result, attempts })) return;
    const known = previousFailure(row);
    if (known && !use(Attempts).count({ reminderId: row.$ref, attempt: known.attempt })) use(Attempts).create(known);
    return use(Attempts).create({ reminderId: row.$ref, attempt: attempts, startedAt: Date.now(), endedAt: null, result });
  });
  if (!attempt) return;
  const sending = { $ref: row.$ref, result, attempts, message: row.message };
  if (signal.aborted) {
    await transaction(use => {
      use(Reminders).update(sending, { pending: row.pending, result: row.result, attempts: row.attempts });
      use(Attempts).remove({ $ref: attempt.$ref });
    });
    return;
  }

  const input = { target: JSON.parse(row.target), message: JSON.parse(row.message) };
  const receipt = await deliver(channel, input, shutdownSignal ?? signal, row.$ref, credential);
  const endedAt = Date.now();
  const temporary = receipt.status === 'failed' && receipt.retryable === true;
  const retry = (temporary && automatic) || (receipt.status === 'unconfirmed' && canRepeat);
  let outcome: PushResult = receipt;
  if (receipt.status === 'failed' && uncertain) outcome = { status: 'unconfirmed', reason: receipt.reason };
  else if (temporary && retry) outcome = { status: 'pending', reason: receipt.reason };
  return transaction(use => {
    const reminders = use(Reminders);
    const canceled = retry && config && !use(Settings).count({ $ref: config.$ref, targetVersion: config.targetVersion });
    const result = canceled && outcome.status === 'pending'
      ? { status: 'skipped', reason: '渠道已停用或接收目标已变更' }
      : outcome;
    const pending = retry && !canceled;
    const changes = { pending, result: JSON.stringify(result) };
    if (!reminders.update(sending, changes)) return;
    if (config && result.status === 'failed') {
      use(FailedTargets).insertIgnore(['reminderId'], { reminderId: row.$ref, targetVersion: config.targetVersion });
    }
    use(Attempts).update({ $ref: attempt.$ref }, { endedAt, result: JSON.stringify(receipt) });
    return { ...row, ...changes, attempts };
  });
}

function deliveryQueue(channels: ReadonlyMap<string, PushChannel>, runtime: ModuleRuntime, prepare?: PrepareChannel, id?: string) {
  const { signal, transaction } = runtime;
  let worker = Promise.resolve();
  let queued = false;
  let timer: NodeJS.Timeout | undefined;
  let deadlines = new Map<string, number>();

  function enqueue() {
    if (queued) return;
    queued = true;
    worker = worker.then(checkPending).catch(error => console.error('待发消息处理失败', error));
  }

  async function checkPending() {
    queued = false;
    clearTimeout(timer);
    if (signal.aborted) return;
    const pending = await transaction(use => use(Reminders).get({ pending: true, ...id && { channel: id } }));
    const waiting = new Map<string, number>();
    let next = Infinity;
    for (const row of pending) {
      if (signal.aborted) return;
      if (!id && channels.get(row.channel)?.credentialRefs) continue;
      let deadline = deadlines.get(row.$ref) ?? 0;
      if (deadline <= performance.now()) {
        const delay = await sendReminder(row, channels.get(row.channel), runtime, prepare);
        if (!delay) continue;
        deadline = performance.now() + delay;
      }
      waiting.set(row.$ref, deadline);
      next = Math.min(next, deadline);
    }
    deadlines = waiting;
    if (waiting.size && !signal.aborted) timer = setTimeout(enqueue, Math.max(1, next - performance.now()));
  }

  return {
    enqueue,
    close() {
      clearTimeout(timer);
      return worker;
    },
  };
}

async function sendPending(channels: ReadonlyMap<string, PushChannel>, runtime: ModuleRuntime, prepare?: PrepareChannel) {
  const queues = [deliveryQueue(channels, runtime, prepare)];
  for (const channel of channels.values()) {
    if (channel.credentialRefs) queues.push(deliveryQueue(channels, runtime, prepare, channel.id));
  }
  try {
    for await (const _ of runtime.changes()) {
      for (const queue of queues) queue.enqueue();
    }
  } finally {
    await Promise.all(queues.map(queue => queue.close()));
  }
}

export function createPushModule(channels: readonly PushChannel[], options: PushOptions = {}): ProductModule {
  const { reliable = false, managed = false, credentials } = options;
  const registered = new Map<string, PushChannel>();
  for (const channel of channels) {
    if (!hasText(channel.id) || /[\p{Surrogate}\u0000]/u.test(channel.id) || registered.has(channel.id)) {
      throw new Error('无效或重复的推送渠道标识：' + channel.id);
    }
    if (typeof channel.availability !== 'function' || typeof channel.send !== 'function') {
      throw new Error('推送渠道需要可用性检查和发送方法：' + channel.id);
    }
    if (channel.credentialRefs !== undefined && (!managed || !Array.isArray(channel.credentialRefs) ||
        !channel.credentialRefs.length || channel.credentialRefs.some(ref => !hasText(ref) || /[\p{Surrogate}\u0000]/u.test(ref)))) {
      throw new Error('请开启渠道管理并指定有效的凭据引用列表');
    }
    registered.set(channel.id, channel);
  }
  const { configure, setEnabled, channels: status, testConnection, prepare } =
    channelManagement(registered, credentials, reliable ? (use, row) => skipOldTargets(registered.get(row.channel), use, row) : undefined);

  const retrying = new Set<string>();
  async function retry(input: unknown, context: ActionContext): Promise<PushRetryResult> {
    const { id, attempts } = fields(input, ['id', 'attempts']);
    if (!hasText(id) || typeof attempts !== 'number' || !Number.isSafeInteger(attempts) || attempts < 1) {
      throw new InvalidDraft('请指定消息编号和失败时的尝试次数');
    }
    const key = JSON.stringify([context.directory, id]);
    if (retrying.has(key)) return { retried: false, reason: '正在重试这条消息' };
    retrying.add(key);
    try {
      const original = await context.transaction(use => {
        const [row] = use(Reminders).get({ $ref: id, pending: false, attempts, hidden: false });
        if (!row || !row.message || reminder(row).result.status !== 'failed') return;
        const config = managed ? use(Settings).get({ channel: row.channel })[0] : undefined;
        const [target] = use(FailedTargets).get({ reminderId: id });
        if (target && !config) return;
        // 旧资料没有失败时的版本，只有从未停用或换目标的渠道能确认仍是原目标。
        if (config && config.targetVersion !== (target?.targetVersion ?? 0)) return;
        return { row, config };
      });
      if (!original) {
        return { retried: false, reason: '这次失败已不能重试，请刷新记录' };
      }
      const { row, config } = original;
      const channel = registered.get(row.channel);
      if (!channel || channel.immediateOnly) return { retried: false, reason: '当前渠道不支持可靠推送' };
      const reason = (managed && skipReason(channel, config, row.target)) ||
        channel.validateTarget?.(JSON.parse(row.target), config?.credentialRef || undefined);
      if (reason) return { retried: false, reason };
      const { availability, credential } = await prepare(channel, context.signal, config);
      if (!availability.available) return { retried: false, reason: availability.reason };
      const saved = await deliverReminder(row, channel, context, credential, config);
      return saved ? { retried: true, record: reminder(saved) } : { retried: false, reason: '请重新核对消息或渠道配置' };
    } finally {
      retrying.delete(key);
    }
  }

  async function send(input: unknown, { signal, transaction }: ActionContext, test = false) {
    if (managed && !test) fields(input, ['channel', 'target', 'message']);
    const data = test ? fields(input, ['channel', 'message']) : request(input);
    const { channel, message } = data;
    if (!hasText(channel) || typeof message !== 'string') throw new InvalidDraft('请指定渠道和消息文本');
    const selected = registered.get(channel);
    if (!selected) throw new InvalidDraft('未注册的推送渠道：' + channel);
    const config = managed ? await transaction(use => {
      const [row] = use(Settings).get({ channel });
      if (!row) throw new InvalidDraft('请先配置渠道');
      if (!test && !sameTarget(selected, row.target, encodeTarget(data.target as PushMessage['target']))) {
        throw new InvalidDraft('发送目标与渠道配置不符');
      }
      return row;
    }) : undefined;
    const target: PushMessage['target'] = config ? JSON.parse(config.target) : data.target as PushMessage['target'];
    const { availability, credential } = await prepare(selected, signal, config);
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
      : await deliver(selected, { target, message }, signal, undefined, credential);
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
    observable: ['list'],
    observableInputs: ['list'],
    management: [
      'clearHistory',
      ...(reliable ? ['detail', 'messagesForTask', 'sourceTask', 'retry'] : []),
      ...(managed ? ['configure', 'setEnabled', 'channels', 'testConnection', 'testSend', 'send'] : []),
    ],
    models: [Deliveries, ...(reliable ? [Reminders, Attempts, Sources, FailedTargets] : []), ...(managed ? [Settings] : [])],
    background: reliable ? runtime => sendPending(registered, runtime, managed ? prepare : undefined) : undefined,
    previewRestore({ model, fields }, converted) {
      if (converted && (model === 'push:reminder' || model === 'push:delivery')) checkDestination(fields);
      if (converted && (model === 'push:delivery' || model === 'push:attempt')) restoredResult(fields.result, true);
      if (reliable && model === 'push:reminder' && restoredReminder(fields.result, converted).skipped) return 'skipMessage';
    },
    afterRestore: reliable ? restoreHistory : undefined,
    registerPush: reliable ? (input, use, runId) => {
      const { channel, target, message } = request(input);
      if (!input || typeof input !== 'object' || !('dedupKey' in input) || !hasText(input.dedupKey) ||
          /[\p{Surrogate}\u0000]/u.test(input.dedupKey)) throw new InvalidDraft('无效的推送去重键');
      const selected = registered.get(channel);
      const config = managed ? use(Settings).get({ channel })[0] : undefined;
      if (!selected?.credentialRefs || config?.credentialRef) {
        const error = selected?.validateTarget?.(target, config?.credentialRef || undefined);
        if (error) throw new InvalidDraft(error);
      }
      const key = { channel, target: encodeTarget(target), dedupKey: input.dedupKey };
      const reminders = use(Reminders);
      const existing = selected?.normalizeTarget
        ? reminders.get({ channel, dedupKey: key.dedupKey }).find(row => sameTarget(selected, row.target, key.target))
        : reminders.get(key)[0];
      const text = JSON.stringify(message);
      const digest = createHash('sha256').update(text).digest('hex');
      if (existing) {
        if (existing.digest !== digest) throw new InvalidDraft('推送去重键已对应另一条消息');
        return reminder(existing);
      }
      if (!selected) throw new InvalidDraft('未注册的推送渠道：' + channel);
      const reason = selected.immediateOnly ? immediateOnlyReason :
        managed && skipReason(selected, config, key.target);
      const result = JSON.stringify(reason ? { status: 'skipped', reason } : { status: 'pending' });
      const saved = reminders.create({ ...key, digest, message: reason ? '' : text, result, pending: !reason });
      if (runId) use(Sources).create({ reminderId: saved.$ref, runId });
      return reminder(saved);
    } : undefined,
    operations: {
      ...managed && { configure, setEnabled },
      ...reliable && { detail, messagesForTask, sourceTask },
      list(input, use) {
        const { channel, target } = fields(input ?? {}, ['channel', 'target']);
        if (channel !== undefined && !hasText(channel)) throw new InvalidDraft('无效的渠道标识');
        const filter = channel === undefined ? {} : { channel };
        const deliveries = use(Deliveries).get(filter).map(record);
        const records = reliable ? deliveries.concat(use(Reminders).get({ ...filter, hidden: false }).map(reminder)) : deliveries;
        if (target === undefined) return records;
        return records.filter(item => {
          const selected = registered.get(item.channel);
          return encodeTarget(item.target, selected) === encodeTarget(target as PushMessage['target'], selected);
        });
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
            use(Attempts).remove({ reminderId: item.$ref });
            use(FailedTargets).remove({ reminderId: item.$ref });
            use(Sources).remove({ reminderId: item.$ref });
            count += reminders.update({ $ref: item.$ref }, { message: '', hidden: true });
          }
        }
        return count;
      },
    },
    actions: {
      ...reliable && { retry },
      ...managed && { channels: status, testConnection, testSend: (input, context) => send(input, context, true) },
      send,
    },
  };
}
