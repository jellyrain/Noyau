import { defineModel, InvalidDraft, type ModuleRuntime, type ProductModule, type Saved, type UseModel } from '@rain-noyau/extension-contract';
import { acceptRun } from './runs';
import { nextOccurrence, readSchedule, scheduleFields } from './calendar';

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
  name: '', ...scheduleFields, enabled: true, nextAt: 0, lastRunId: '',
});

function view(record: Saved<typeof Plans.defaults>) {
  const { $ref, nextAt, lastRunId, time, timeZone, weekdays, startAt, intervalMs, ...plan } = record;
  const result = { ...plan, id: $ref, nextAt: plan.enabled ? nextAt : null, lastRunId: lastRunId || null };
  if (plan.kind === 'interval') return { ...result, startAt, intervalMs };
  if (plan.kind === 'weekly') return { ...result, time, timeZone, weekdays: weekdays.map(Number) };
  return { ...result, time, timeZone };
}

function taskName(input: unknown, definitions: ReadonlyMap<string, unknown>) {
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

export function planOperations(definitions: ReadonlyMap<string, unknown>, clock: TaskClock): ProductModule['operations'] {
  return {
    run(input, use) {
      return acceptRun(use, taskName(input, definitions));
    },
    listPlans(_, use) {
      return use(Plans).get({}, { orderBy: { nextAt: 'asc' } }).map(view);
    },
    createPlan(input, use) {
      const name = taskName(input, definitions);
      const schedule = readSchedule(input);
      const nextAt = nextOccurrence(schedule, clock.now());
      const enabled = input && typeof input === 'object' && 'enabled' in input ? input.enabled : true;
      if (typeof enabled !== 'boolean') throw new InvalidDraft('启用状态须为布尔值');
      return view(use(Plans).create({ name, ...schedule, enabled, nextAt }));
    },
    updatePlan(input, use) {
      const plan = findPlan(input, use);
      const schedule = readSchedule(input);
      const changes = { ...schedule, nextAt: nextOccurrence(schedule, clock.now()) };
      use(Plans).update({ $ref: plan.$ref }, changes);
      return view({ ...plan, ...changes });
    },
    pausePlan(input, use) {
      const plan = findPlan(input, use);
      use(Plans).update({ $ref: plan.$ref }, { enabled: false });
      return view({ ...plan, enabled: false });
    },
    enablePlan(input, use) {
      const plan = findPlan(input, use);
      if (plan.enabled) return view(plan);
      const changes = { enabled: true, nextAt: nextOccurrence(plan, clock.now()) };
      use(Plans).update({ $ref: plan.$ref }, changes);
      return view({ ...plan, ...changes });
    },
    deletePlan(input, use) {
      const plan = findPlan(input, use);
      return use(Plans).remove({ $ref: plan.$ref }) === 1;
    },
  };
}

function advancePlans(use: UseModel, definitions: ReadonlyMap<string, unknown>, now: number) {
  const plans = use(Plans);
  let earliest = Infinity;
  for (const plan of plans.get({ enabled: true })) {
    if (!definitions.has(plan.name)) continue;
    let nextAt = plan.nextAt;
    if (nextAt <= now) {
      const lastRunId = acceptRun(use, plan.name);
      nextAt = nextOccurrence(plan, now);
      plans.update({ $ref: plan.$ref }, { nextAt, lastRunId });
    }
    earliest = Math.min(earliest, nextAt);
  }
  return earliest;
}

export async function watchPlans(definitions: ReadonlyMap<string, unknown>, runtime: ModuleRuntime, clock: TaskClock) {
  const { signal, transaction } = runtime;
  let cancel: (() => void) | undefined;
  let pending = Promise.resolve();
  function refresh() {
    pending = pending.then(async () => {
      cancel?.();
      if (signal.aborted) return;
      let at: number;
      try {
        at = await transaction(use => signal.aborted ? Infinity : advancePlans(use, definitions, clock.now()));
      } catch (error) {
        console.error('执行计划未保存', error);
        at = clock.now() + 5_000;
      }
      if (!signal.aborted && Number.isFinite(at)) cancel = clock.schedule(at, refresh);
    });
    return pending;
  }
  try {
    for await (const _ of runtime.changes()) await refresh();
  } finally {
    await pending;
    cancel?.();
  }
}
