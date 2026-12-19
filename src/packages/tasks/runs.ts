import { defineModel, InvalidDraft, json, nullable, type Json, type UseModel } from '@rain-noyau/extension-contract';
import type { TaskDefinition } from './index';

export enum RunStatus {
  Pending = 'pending',
  Running = 'running',
  Stopped = 'stopped',
  Completed = 'completed',
  Skipped = 'skipped',
  Unconfirmed = 'unconfirmed',
}

export const Runs = defineModel('run', { name: '', status: RunStatus.Pending });
export const Attempts = defineModel('attempt', {
  runId: '', attempt: 0, startedAt: 0, endedAt: nullable(0), timedOutAt: nullable(0), status: RunStatus.Running,
  progress: nullable(json({})), error: nullable(''), restored: false,
}, { unique: [['runId', 'attempt']] });
export const StopRequests = defineModel('stopRequest', {
  attemptId: '', reason: '', requestedAt: 0,
}, { unique: [['attemptId']] });
export const Requests = defineModel('request', {
  runId: '', group: '', input: nullable(json({})), position: 0, started: false,
}, { unique: [['runId']] });

function pendingRuns(use: UseModel) {
  const requests = use(Requests);
  return use(Runs).get({ status: RunStatus.Pending })
    .map(run => ({ ...run, request: requests.get({ runId: run.$ref })[0] }))
    .sort((a, b) => (a.request?.position ?? 0) - (b.request?.position ?? 0));
}

function findRun(input: unknown, use: UseModel) {
  if (!input || typeof input !== 'object' || !('id' in input) || typeof input.id !== 'string') {
    throw new InvalidDraft('需要任务标识');
  }
  const [run] = use(Runs).get({ $ref: input.id });
  if (!run) throw new InvalidDraft('任务不存在');
  return run;
}

export function cancelRun(input: unknown, use: UseModel, requestedAt: number) {
  const run = findRun(input, use);
  if (run.status !== RunStatus.Running) return;
  const [attempt] = use(Attempts).get({ runId: run.$ref, status: RunStatus.Running });
  if (!attempt) return;
  if (requestStop(use, attempt.$ref, 'cancel', requestedAt)) return attempt.$ref;
}

export function latestAttempt(use: UseModel, runId: string) {
  return use(Attempts).get({ runId }, { orderBy: { attempt: 'desc' }, limit: 1 }).at(0);
}

export function retryRun(input: unknown, use: UseModel, definitions: ReadonlyMap<string, TaskDefinition>) {
  const run = findRun(input, use);
  if (!input || typeof input !== 'object' || !('attempt' in input) || typeof input.attempt !== 'number' ||
      !Number.isSafeInteger(input.attempt) || input.attempt < 1) {
    throw new InvalidDraft('需要核对过的执行序号');
  }
  if (Object.keys(input).some(key => key !== 'id' && key !== 'attempt')) {
    throw new InvalidDraft('重试只接受任务标识和执行序号');
  }
  if (run.status !== RunStatus.Unconfirmed && run.status !== RunStatus.Stopped) return false;
  if (definitions.get(run.name)?.safeToRetry !== true) return false;
  const last = latestAttempt(use, run.$ref);
  if (last?.attempt !== input.attempt || last.restored) return false;
  if (!use(Requests).count({ runId: run.$ref, started: true })) return false;
  use(Runs).update({ $ref: run.$ref }, { status: RunStatus.Pending });
  return true;
}

export function requestStop(use: UseModel, attemptId: string, reason: 'cancel' | 'timeout', requestedAt: number) {
  const result = use(StopRequests).insertIgnore(['attemptId'], { attemptId, reason, requestedAt });
  return result.status === 'created';
}

export function runDetail(input: unknown, use: UseModel) {
  const run = findRun(input, use);
  const attempts = use(Attempts).get({ runId: run.$ref }, { orderBy: { attempt: 'asc' } })
    .map(({ $ref, attempt, status, progress, error, startedAt, endedAt, timedOutAt }) => {
      const [stop] = use(StopRequests).get({ attemptId: $ref });
      return {
        attempt, status, progress, error, startedAt, endedAt,
        durationMs: endedAt === null || endedAt < startedAt ? null : endedAt - startedAt,
        ...timedOutAt !== null && timedOutAt > startedAt && { timedOutAt },
        ...stop && { stopRequest: { reason: stop.reason, requestedAt: stop.requestedAt } },
      };
    });
  return { id: run.$ref, name: run.name, status: run.status, attempts };
}

export function claimRun(use: UseModel, definitions: ReadonlyMap<string, TaskDefinition>, startedAt: number) {
  const runs = use(Runs);
  const requests = use(Requests);
  const busy = new Set(runs.get({ status: RunStatus.Running })
    .map(run => requests.get({ runId: run.$ref })[0]?.group ?? ''));
  for (const record of pendingRuns(use)) {
    const task = definitions.get(record.name);
    const group = record.request?.group ?? '';
    if (!task || busy.has(group)) continue;
    const runId = record.$ref;
    const last = latestAttempt(use, runId);
    if (last && task.safeToRetry !== true) {
      runs.update({ $ref: runId }, { status: last.status });
      continue;
    }
    if (record.request) requests.update({ runId }, { started: true });
    runs.update({ $ref: runId }, { status: RunStatus.Running });
    const attempt = use(Attempts).create({
      runId, attempt: (last?.attempt ?? 0) + 1, startedAt, endedAt: null, timedOutAt: null, progress: null, error: null,
    });
    return { task, id: runId, input: record.request?.input ?? null, attemptId: attempt.$ref, startedAt };
  }
}

export function taskGroup(task: TaskDefinition, input: Json) {
  if (task.group === undefined) return '';
  const group = typeof task.group === 'function' ? task.group(input) : task.group;
  if (typeof group !== 'string' || !group.trim()) throw new InvalidDraft('任务分组须为非空字符串');
  return group;
}

export function acceptRun(use: UseModel, task: TaskDefinition, input: Json = null) {
  const { name, merge } = task;
  const group = taskGroup(task, input);
  const requests = use(Requests);
  if (merge) {
    for (const record of pendingRuns(use)) {
      if (record.name !== name || record.request?.group !== group || record.request.started) continue;
      const merged = merge(record.request.input, input);
      if (merged === undefined) continue;
      if (taskGroup(task, merged) !== group) throw new InvalidDraft('合并不能改变任务分组');
      requests.update({ runId: record.$ref }, { input: merged });
      return record.$ref;
    }
  }
  const [last] = requests.get({}, { orderBy: { position: 'desc' }, limit: 1 });
  const runId = use(Runs).create({ name, status: RunStatus.Pending }).$ref;
  requests.create({ runId, group, input, position: (last?.position ?? 0) + 1 });
  return runId;
}
