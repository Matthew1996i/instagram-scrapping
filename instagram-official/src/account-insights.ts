import type { GrowthPoint } from './daily-follower-growth';
import { mapFollowerGrowth, type FollowerGrowth } from './follower-growth';
import { ConnectionError } from './types';

export const insightMetrics = ['views', 'reach', 'total_interactions', 'accounts_engaged', 'likes', 'comments', 'saves', 'shares', 'profile_links_taps'] as const;
export type InsightMetric = typeof insightMetrics[number];
export type InsightResponse = { data?: Array<{ name?: string; total_value?: { value?: unknown };
  values?: Array<{ value?: unknown; end_time?: string }> }> };
export type AccountInsights = { limitation?: 'outside_retention' | 'unique_totals_unavailable'; range?: { from: string; to: string }; status: 'available' | 'permission_required' | 'unavailable'; fetchedAt: string;
  dailyGrowth: GrowthPoint[]; growth: FollowerGrowth; totals: Record<InsightMetric, number | null>; reach: Array<{ at: string; value: number }> };
export const insightRange = (from: string, to: string, now = Date.now()) => {
  const since = Date.parse(from), until = Math.min(Date.parse(to), now);
  if (!Number.isFinite(since) || !Number.isFinite(until) || until <= since || until - since > 366 * 86400_000)
    throw new ConnectionError(400, 'Selecione um período válido de até um ano para consultar o Instagram.');
  return { since: String(Math.floor(since / 1000)), until: String(Math.floor(until / 1000)) };
};
export const mapInsights = (totals: InsightResponse, series: InsightResponse, status: AccountInsights['status'] = 'available'): AccountInsights => ({
  status, fetchedAt: new Date().toISOString(), growth: mapFollowerGrowth({}), dailyGrowth: [],
  totals: Object.fromEntries(insightMetrics.map(name => {
    const value = totals.data?.find(metric => metric.name === name)?.total_value?.value;
    return [name, typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null];
  })) as Record<InsightMetric, number | null>,
  reach: (series.data?.find(metric => metric.name === 'reach')?.values || []).flatMap(point =>
    typeof point.value === 'number' && Number.isFinite(point.value) && point.value >= 0 && point.end_time && Number.isFinite(Date.parse(point.end_time))
      ? [{ at: point.end_time, value: point.value }] : []),
});
