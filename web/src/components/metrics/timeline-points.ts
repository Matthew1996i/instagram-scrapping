import dayjs, { type Dayjs } from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
dayjs.extend(utc);
dayjs.extend(timezone);
import type { Metric } from '@/services/profiles/profiles.types';

export const timelinePoints = (history: Metric[], start: Dayjs, end: Dayjs) => {
  const byDay = new Map<string, Metric[]>();
  for (const row of history) {
    const timestamp = Date.parse(row.capturedAt);
    if (!Number.isFinite(timestamp) || timestamp < start.valueOf() || timestamp > end.valueOf()) continue;
    const day = dayjs(row.capturedAt).tz('America/Sao_Paulo').format('YYYY-MM-DD');
    byDay.set(day, [...(byDay.get(day) ?? []), row]);
  }
  const days = end.startOf('day').diff(start.startOf('day'), 'day');
  return Array.from({ length: Math.max(0, days + 1) }, (_, offset) => {
    const current = start.startOf('day').add(offset, 'day');
    const measurements = byDay.get(current.format('YYYY-MM-DD'))?.sort((a, b) =>
      Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
    return measurements?.length ? measurements.map(metric => ({
      time: Date.parse(metric.capturedAt), capturedAt: metric.capturedAt,
      followers: metric.followers, following: metric.following,
    })) : [{ time: Math.max(start.valueOf(), Math.min(end.valueOf(), current.hour(12).valueOf())), capturedAt: null, followers: null, following: null }];
  }).flat();
};
