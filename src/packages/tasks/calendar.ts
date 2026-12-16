import { InvalidDraft } from '@rain-noyau/extension-contract';

export const scheduleFields = { kind: '', time: '', timeZone: '' };

export function readSchedule(input: unknown) {
  if (!input || typeof input !== 'object' || !('kind' in input) || input.kind !== 'daily' ||
      !('time' in input) || typeof input.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time) ||
      !('timeZone' in input) || typeof input.timeZone !== 'string') {
    throw new InvalidDraft('每日计划需要 HH:mm 格式的时刻和时区');
  }
  return { kind: input.kind, time: input.time, timeZone: input.timeZone };
}

const day = 86_400_000;

export function nextOccurrence({ time, timeZone }: typeof scheduleFields, now: number) {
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
  const [hour, minute] = time.split(':').map(Number);
  const today = Math.floor(local(now) / day) * day;
  for (let target = today + (hour * 60 + minute) * 60_000; ; target += day) {
    const at = target + (target - local(target));
    if (at > now) return at;
  }
}
