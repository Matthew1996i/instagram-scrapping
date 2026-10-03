import dayjs, { type Dayjs } from 'dayjs';
import type { Metric } from '@/services/profiles/profiles.types';

export const timelinePoints = (history: Metric[], start: Dayjs, end: Dayjs) => {
  const byDay = new Map<string, Metric[]>();
  for (const row of history) {
    const day = dayjs(row.capturedAt).format('YYYY-MM-DD');
    byDay.set(day, [...(byDay.get(day) ?? []), row]);
  }
  const days = end.diff(start, 'day');
  return Array.from({ length: Math.max(0, days + 1) }, (_, offset) => {
    const current = start.add(offset, 'day');
    const measurements = byDay.get(current.format('YYYY-MM-DD'))?.sort((a, b) =>
      Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
    return measurements?.length ? measurements.map(metric => ({
      time: Date.parse(metric.capturedAt), capturedAt: metric.capturedAt,
      followers: metric.followers, following: metric.following,
    })) : [{ time: current.hour(12).valueOf(), capturedAt: null, followers: null, following: null }];
  }).flat();
};
