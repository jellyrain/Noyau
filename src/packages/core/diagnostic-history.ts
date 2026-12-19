import { InvalidDraft, type Json } from '@rain-noyau/extension-contract';

type ReadHistory = (module: 'tasks' | 'push', operation: string, input: Json) => Promise<unknown>;

function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InvalidDraft('无效的诊断参数或历史记录');
  return value as Record<string, unknown>;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new InvalidDraft('无效的历史记录列表');
  return value;
}

function identifier(value: unknown, model: string) {
  const prefix = model + '/';
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  if (typeof value !== 'string' || !value.startsWith(prefix) || !uuid.test(value.slice(prefix.length))) {
    throw new InvalidDraft('需要有效的历史记录标识');
  }
  return value;
}

function integer(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new InvalidDraft('无效的诊断时间或执行序号');
  return value;
}

function category(value: unknown, known: readonly string[]) {
  return typeof value === 'string' && known.includes(value) ? value : 'unknown';
}

const taskStates = ['pending', 'running', 'completed', 'stopped', 'skipped', 'unconfirmed'];
const messageStates = ['pending', 'failed', 'unconfirmed', 'accepted', 'skipped'];
const planStates = ['onTime', 'catchUp', 'notDue', 'skipped', 'unknown'];
const planReasons = ['onTime', 'timerTolerance', 'latest', 'skip', 'superseded', 'offSchedule', 'paused', 'unrecorded', 'noHistory'];

async function planHistory(read: ReadHistory, id: string, at: number) {
  const { status, reason, due, acceptedAt, runId } = record(await read('tasks', 'planHistory', { id, at }));
  return {
    id, at, status: category(status, planStates), reason: category(reason, planReasons),
    due: typeof due === 'boolean' ? due : null, acceptedAt: acceptedAt === null ? null : integer(acceptedAt),
    runId: runId === null ? null : identifier(runId, 'tasks:run'),
  };
}

function timing({ attempt, startedAt, endedAt }: Record<string, unknown>) {
  return {
    attempt: integer(attempt),
    startedAt: startedAt === null ? null : integer(startedAt),
    endedAt: endedAt === null ? null : integer(endedAt),
  };
}

async function messageHistory(read: ReadHistory, runId: string) {
  const messages = [];
  const channels = new Map<string, number>();
  for (const ref of list(await read('push', 'messagesForTask', { runId }))) {
    const id = identifier(ref, 'push:reminder');
    const detail = record(await read('push', 'detail', { id }));
    const message = record(detail.record);
    if (message.id !== id || typeof message.channel !== 'string') throw new InvalidDraft('无效的推送历史');
    const channel = channels.get(message.channel) ?? channels.size + 1;
    channels.set(message.channel, channel);
    const attempts = list(detail.attempts).map(value => {
      const entry = record(value);
      const status = category(record(entry.result).status, messageStates);
      const error = status === 'failed' ? 'deliveryFailed' : status === 'unconfirmed' ? 'receiptUnknown' : null;
      return { ...timing(entry), status, error };
    });
    messages.push({ id, channel, status: category(record(message.result).status, messageStates), attempts });
  }
  return messages;
}

export async function readDiagnostics(input: unknown, reliable: boolean, read: ReadHistory) {
  const query = record(input);
  const keys = Object.keys(query);
  const plans = [];
  let id;
  if (keys.length === 2 && keys.includes('planId') && keys.includes('at')) {
    const plan = await planHistory(read, identifier(query.planId, 'tasks:plan'), integer(query.at));
    plans.push(plan);
    if (!plan.runId) return { plans, task: null, messages: [] };
    id = plan.runId;
  } else if (keys.length === 1 && keys[0] === 'runId') {
    id = identifier(query.runId, 'tasks:run');
  } else throw new InvalidDraft('请指定一次计划或任务');
  for (const source of list(await read('tasks', 'sourcePlans', { id }))) {
    const origin = record(source);
    const planId = identifier(origin.id, 'tasks:plan');
    const at = integer(origin.at);
    if (!plans.some(plan => plan.id === planId && plan.at === at)) {
      const plan = await planHistory(read, planId, at);
      if (plan.runId !== id) throw new InvalidDraft('来源计划与任务不符');
      plans.push(plan);
    }
  }
  const task = record(await read('tasks', 'detail', { id }));
  if (task.id !== id) throw new InvalidDraft('无效的任务历史');
  const attempts = list(task.attempts).map(value => {
    const entry = record(value);
    const error = typeof entry.error === 'string' ? 'taskException' : null;
    const stop = entry.stopRequest === undefined ? undefined : record(entry.stopRequest);
    return {
      ...timing(entry), status: category(entry.status, taskStates), error,
      ...entry.timedOutAt !== undefined && { timedOutAt: integer(entry.timedOutAt) },
      ...stop && { stopRequest: { reason: category(stop.reason, ['timeout', 'cancel']), requestedAt: integer(stop.requestedAt) } },
    };
  });
  const messages = reliable ? await messageHistory(read, id) : null;
  return { plans, task: { id, status: category(task.status, taskStates), attempts }, messages };
}
