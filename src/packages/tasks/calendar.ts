import { InvalidDraft } from '@rain-noyau/extension-contract';

export const scheduleFields = { kind: '', time: '', timeZone: '', weekdays: [] as string[], startAt: 0, intervalMs: 0 };

export function scheduleView(id: string, plan: typeof scheduleFields & { name: string; enabled: boolean; catchUp: string }) {
  const { name, enabled, catchUp, kind, time, timeZone, weekdays, startAt, intervalMs } = plan;
  const base = { id, name, enabled, catchUp, kind };
  if (kind === 'interval') return { ...base, startAt, intervalMs };
  if (kind === 'weekly') return { ...base, time, timeZone, weekdays: weekdays.map(Number) };
  return { ...base, time, timeZone };
}

export function validInstant(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && Number.isFinite(new Date(value).getTime());
}

export function readSchedule(input: unknown) {
  if (!input || typeof input !== 'object' || !('kind' in input)) throw new InvalidDraft('需要指定执行计划类型');
  if (input.kind === 'interval') {
    if (!('startAt' in input) || !validInstant(input.startAt) || !('intervalMs' in input) ||
        typeof input.intervalMs !== 'number' || !Number.isSafeInteger(input.intervalMs) || input.intervalMs <= 0 ||
        !validInstant(input.startAt + input.intervalMs)) {
      throw new InvalidDraft('固定间隔计划需要有效的起点时间戳和正整数毫秒间隔');
    }
    return { ...scheduleFields, kind: input.kind, startAt: input.startAt, intervalMs: input.intervalMs };
  }
  if ((input.kind !== 'daily' && input.kind !== 'weekly') ||
      !('time' in input) || typeof input.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time) ||
      !('timeZone' in input) || typeof input.timeZone !== 'string') {
    throw new InvalidDraft('每日和每周计划需要 HH:mm 格式的时刻和时区');
  }
  const schedule = { ...scheduleFields, kind: input.kind, time: input.time, timeZone: input.timeZone };
  if (input.kind === 'daily') return schedule;

  const weekdays = 'weekdays' in input ? input.weekdays : undefined;
  if (!Array.isArray(weekdays) || weekdays.length === 0 || weekdays.length > 7 ||
      weekdays.some(day => !Number.isInteger(day) || day < 1 || day > 7) || new Set(weekdays).size !== weekdays.length) {
    throw new InvalidDraft('每周计划需要选择星期一到星期日中的一天或多天，不能重复');
  }
  return { ...schedule, weekdays: weekdays.map(String) };
}

const day = 86_400_000;

export function occurrence(schedule: typeof scheduleFields, now: number, direction: 'next' | 'latest' = 'next') {
  if (schedule.kind === 'interval') {
    const { startAt, intervalMs } = schedule;
    if (startAt > now) return startAt;
    const latest = now - (now - startAt) % intervalMs;
    if (direction === 'latest') return latest;
    const nextAt = latest + intervalMs;
    if (!validInstant(nextAt)) throw new InvalidDraft('下次执行时间超出日期范围');
    return nextAt;
  }
  const { time, timeZone, weekdays } = schedule;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en', {
      timeZone, year: 'numeric', month: 'numeric', day: 'numeric',
      hourCycle: 'h23', hour: 'numeric', minute: 'numeric',
    });
  } catch {
    throw new InvalidDraft('无效的计划时区');
  }
  function local(at: number) {
    const parts = Object.fromEntries(formatter.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  }
  function resolve(target: number) {
    // 先试跳变前的时区偏移，重复的当地时刻只选第一次。
    const before = target - day;
    const candidate = target + (before - local(before));
    const wallTime = local(candidate);
    if (wallTime === target) return candidate;

    const adjusted = candidate + (target - wallTime);
    if (local(adjusted) === target) return adjusted;

    // 前后两种偏移都无法还原当地时刻，在跳过的区间里找第一个有效时刻。
    let low = Math.min(candidate, adjusted);
    let high = Math.max(candidate, adjusted);
    while (high - low > 1) {
      const mid = low + Math.floor((high - low) / 2);
      if (local(mid) < target) low = mid;
      else high = mid;
    }
    return high;
  }
  const [hour, minute] = time.split(':').map(Number);
  const today = Math.floor(local(now) / day) * day;
  const first = today + (hour * 60 + minute) * 60_000;
  for (let offset = 0; offset <= 7; offset++) {
    const target = first + (direction === 'next' ? offset : -offset) * day;
    if (schedule.kind === 'weekly' && !weekdays.includes(String(new Date(target).getUTCDay() || 7))) continue;
    const at = resolve(target);
    if (direction === 'next' ? at > now : at <= now) return at;
  }
  throw new InvalidDraft('找不到有效的计划时间');
}
