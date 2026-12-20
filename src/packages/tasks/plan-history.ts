import { defineModel, InvalidDraft, nullable, type Saved, type UseModel } from '@rain-noyau/extension-contract';
import { occurrence, scheduleFields, scheduleView, validInstant } from './calendar';
import type { Plans } from './plans';

const planFields = { planId: '', name: '', ...scheduleFields, catchUp: '', enabled: true };

export const PlanRevisions = defineModel('planRevision', {
  ...planFields, changedAt: 0, deleted: false,
}, { unique: [['planId', 'changedAt']] });

export const PlanHistory = defineModel('planHistory', {
  ...planFields, firstAt: 0, scheduledAt: 0, processedAt: 0, onTime: false, runId: nullable(''),
});

function snapshot({ $ref, name, kind, time, timeZone, weekdays, startAt, intervalMs, catchUp, enabled }: Saved<typeof Plans.defaults>) {
  return { planId: $ref, name, kind, time, timeZone, weekdays, startAt, intervalMs, catchUp, enabled };
}

export function recordChange(use: UseModel, plan: Saved<typeof Plans.defaults>, changedAt: number, deleted = false) {
  use(PlanRevisions).upsert(['planId', 'changedAt'], { ...snapshot(plan), changedAt, deleted });
}

export function recordTrigger(use: UseModel, plan: Saved<typeof Plans.defaults>, scheduledAt: number,
  processedAt: number, onTime: boolean, runId: string | null) {
  // 一次唤醒可能跨过大量固定间隔，只记录这次处理的时间范围，最后一个时刻才可能受理。
  use(PlanHistory).create({ ...snapshot(plan), firstAt: plan.nextAt, scheduledAt, processedAt, onTime, runId });
}

function revisionAt(use: UseModel, planId: string, at: number) {
  const [revision] = use(PlanRevisions).get({ planId, changedAt: { lt: at } }, { orderBy: { changedAt: 'desc' }, limit: 1 });
  return revision?.deleted ? undefined : revision;
}

export function readPlanHistory(input: unknown, use: UseModel, now: number) {
  if (!input || typeof input !== 'object' || !('id' in input) || typeof input.id !== 'string' || !input.id.trim() ||
      !('at' in input) || !validInstant(input.at)) throw new InvalidDraft('需要执行计划标识和有效的查询时间戳');
  const { id, at } = input;
  const [trigger] = use(PlanHistory).get({ planId: id, firstAt: { lte: at }, scheduledAt: { gte: at } }, { limit: 1 });
  const record = trigger ?? (at <= now ? revisionAt(use, id, at) : undefined);
  const empty = { acceptedAt: null, runId: null };
  if (!record) {
    return { plan: null, due: null, scheduledAt: null, ...empty, status: 'unknown', reason: 'noHistory' };
  }
  const plan = scheduleView(id, record);
  if (trigger?.scheduledAt !== at && occurrence(record, at, 'latest') !== at) {
    return { plan, due: false, scheduledAt: null, ...empty, status: 'notDue', reason: 'offSchedule' };
  }
  if (!plan.enabled) return { plan, due: false, scheduledAt: at, ...empty, status: 'skipped', reason: 'paused' };
  if (!trigger) return { plan, due: true, scheduledAt: at, ...empty, status: 'unknown', reason: 'unrecorded' };
  const { processedAt, runId, onTime } = trigger;
  if (!runId || at !== trigger.scheduledAt) {
    const reason = plan.catchUp === 'skip' ? 'skip' : 'superseded';
    return { plan, due: true, scheduledAt: at, ...empty, status: 'skipped', reason };
  }
  const reason = !onTime ? 'latest' : processedAt === at ? 'onTime' : 'timerTolerance';
  return { plan, due: true, scheduledAt: at, acceptedAt: processedAt, runId, status: onTime ? 'onTime' : 'catchUp', reason };
}
