import type { TaskDefinition } from './index';
import { defineModel, InvalidDraft, json, nullable, type Json, type ModuleRuntime, type ProductModule, type Saved, type UseModel } from '@rain-noyau/extension-contract';
import { acceptRun, taskGroup } from './runs';
import { occurrence, readSchedule, scheduleFields, scheduleView } from './calendar';
import { PlanHistory, readPlanHistory, recordChange, recordTrigger } from './plan-history';

export interface TaskClock {
  now(): number;
  schedule(at: number, wake: () => void): () => void;
}

export const systemClock: TaskClock = {
  now: () => Date.now(),
  schedule(at, wake) {
    const timer = setTimeout(wake, Math.min(at - Date.now(), 60_000));
    return () => clearTimeout(timer);
  },
};

export const Plans = defineModel('plan', {
  name: '', input: nullable(json({})), ...scheduleFields, enabled: true, catchUp: 'latest', nextAt: 0, lastRunId: '', lastScheduledAt: 0,
});

type Plan = Saved<typeof Plans.defaults>;

function view(record: Plan) {
  const { $ref, enabled, input, nextAt, lastRunId, lastScheduledAt } = record;
  return {
    ...scheduleView($ref, record), ...(input !== null && { input }), nextAt: enabled ? nextAt : null,
    lastRunId: lastRunId || null, lastScheduledAt: lastRunId ? lastScheduledAt : null,
  };
}

function changePlan(use: UseModel, plan: Plan, now: number, changes: Partial<Omit<Plan, '$ref'>>) {
  use(Plans).update({ $ref: plan.$ref }, changes);
  const updated = { ...plan, ...changes };
  recordChange(use, updated, now);
  return view(updated);
}

function requestInput(task: TaskDefinition | undefined, input: unknown, fallback: Json = null) {
  const saved = input && typeof input === 'object' && 'input' in input ? input.input as Json : fallback;
  if (task) taskGroup(task, saved);
  return saved;
}

function catchUpPolicy(input: unknown, fallback = 'latest') {
  if (!input || typeof input !== 'object' || !('catchUp' in input)) return fallback;
  if (input.catchUp !== 'latest' && input.catchUp !== 'skip') throw new InvalidDraft('补跑方式须为 latest 或 skip');
  return input.catchUp;
}

function taskName(input: unknown, definitions: ReadonlyMap<string, TaskDefinition>) {
  if (!input || typeof input !== 'object' || !('name' in input) ||
      typeof input.name !== 'string' || !definitions.has(input.name)) {
    throw new InvalidDraft('请指定已注册的任务名称');
  }
  return input.name;
}

function findPlan(input: unknown, use: UseModel) {
  if (!input || typeof input !== 'object' || !('id' in input) || typeof input.id !== 'string') {
    throw new InvalidDraft('需要执行计划标识');
  }
  const [plan] = use(Plans).get({ $ref: input.id });
  if (!plan) throw new InvalidDraft('执行计划不存在');
  return plan;
}

export function planOperations(definitions: ReadonlyMap<string, TaskDefinition>, clock: TaskClock): ProductModule['operations'] {
  return {
    planHistory(input, use) {
      return readPlanHistory(input, use, clock.now());
    },
    sourcePlans(input, use) {
      if (!input || typeof input !== 'object' || !('id' in input) || typeof input.id !== 'string' || !input.id.trim()) {
        throw new InvalidDraft('需要任务标识');
      }
      return use(PlanHistory).get({ runId: input.id }, { orderBy: { scheduledAt: 'asc' } })
        .map(({ planId, scheduledAt }) => ({ id: planId, at: scheduledAt }));
    },
    run(input, use) {
      const task = definitions.get(taskName(input, definitions))!;
      return acceptRun(use, task, (input as { input?: Json }).input);
    },
    listPlans(_, use) {
      return use(Plans).get({}, { orderBy: { nextAt: 'asc' } }).map(view);
    },
    createPlan(input, use) {
      const name = taskName(input, definitions);
      const schedule = readSchedule(input);
      const now = clock.now();
      const nextAt = occurrence(schedule, now);
      const enabled = input && typeof input === 'object' && 'enabled' in input ? input.enabled : true;
      if (typeof enabled !== 'boolean') throw new InvalidDraft('启用状态须为布尔值');
      const plan = use(Plans).create({
        name, ...schedule, input: requestInput(definitions.get(name), input), enabled, nextAt, catchUp: catchUpPolicy(input),
      });
      recordChange(use, plan, now);
      return view(plan);
    },
    updatePlan(input, use) {
      const plan = findPlan(input, use);
      const schedule = readSchedule(input);
      const now = clock.now();
      return changePlan(use, plan, now, {
        ...schedule, input: requestInput(definitions.get(plan.name), input, plan.input),
        nextAt: occurrence(schedule, now), catchUp: catchUpPolicy(input, plan.catchUp),
      });
    },
    pausePlan(input, use) {
      const plan = findPlan(input, use);
      return changePlan(use, plan, clock.now(), { enabled: false });
    },
    enablePlan(input, use) {
      const plan = findPlan(input, use);
      if (plan.enabled) return view(plan);
      const now = clock.now();
      return changePlan(use, plan, now, { enabled: true, nextAt: occurrence(plan, now) });
    },
    deletePlan(input, use) {
      const plan = findPlan(input, use);
      recordChange(use, plan, clock.now(), true);
      return use(Plans).remove({ $ref: plan.$ref }) === 1;
    },
  };
}

export function restoredPlanTime(plan: Record<string, Json>, now: number) {
  const weekdays = Array.isArray(plan.weekdays) ? plan.weekdays.map(Number) : [];
  const schedule = readSchedule({ ...plan, weekdays });
  catchUpPolicy(plan);
  return occurrence(schedule, now);
}

export function restorePlans(use: UseModel, now: number) {
  const plans = use(Plans);
  for (const plan of plans.get({})) {
    plans.update({ $ref: plan.$ref }, { nextAt: restoredPlanTime(plan, now) });
    recordChange(use, plan, now);
  }
}

const timerToleranceMs = 1_000;

function advancePlans(use: UseModel, definitions: ReadonlyMap<string, TaskDefinition>, now: number, scheduledAt: number) {
  const plans = use(Plans);
  let earliest = Infinity;
  for (const plan of plans.get({ enabled: true })) {
    const task = definitions.get(plan.name);
    if (!task) continue;
    let nextAt = plan.nextAt;
    if (nextAt <= now) {
      const lastScheduledAt = occurrence(plan, now, 'latest');
      const onTime = lastScheduledAt === now ||
        (scheduledAt <= nextAt && lastScheduledAt === nextAt && now - nextAt < timerToleranceMs);
      nextAt = occurrence(plan, now);
      const lastRunId = plan.catchUp === 'latest' || onTime ? acceptRun(use, task, plan.input) : null;
      recordTrigger(use, plan, lastScheduledAt, now, onTime, lastRunId);
      plans.update({ $ref: plan.$ref }, { nextAt, ...(lastRunId && { lastRunId, lastScheduledAt }) });
    }
    earliest = Math.min(earliest, nextAt);
  }
  return earliest;
}

export async function* watchPlans(definitions: ReadonlyMap<string, TaskDefinition>, runtime: ModuleRuntime, clock: TaskClock) {
  const { signal, transaction } = runtime;
  let cancel: (() => void) | undefined;
  let pending = Promise.resolve();
  let scheduledAt = Infinity;
  function refresh() {
    pending = pending.then(async () => {
      cancel?.();
      if (signal.aborted) return;
      try {
        scheduledAt = await transaction(use => signal.aborted ? Infinity :
          advancePlans(use, definitions, clock.now(), scheduledAt));
      } catch (error) {
        console.error('执行计划未保存', error);
        scheduledAt = clock.now() + 5_000;
      }
      if (!signal.aborted && Number.isFinite(scheduledAt)) cancel = clock.schedule(scheduledAt, refresh);
    });
    return pending;
  }
  try {
    for await (const _ of runtime.changes()) {
      await refresh();
      yield;
    }
  } finally {
    await pending;
    cancel?.();
  }
}
