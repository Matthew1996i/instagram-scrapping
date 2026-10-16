import { insightMetrics, mapInsights, type AccountInsights } from './account-insights';
type Range = { since: string; until: string };
/** Additive metrics can be combined; unique audiences must never be added across windows. */
export async function insightPeriod(range: Range, read: (range: Range) => Promise<AccountInsights>, now = Date.now()): Promise<AccountInsights> {
  if (Number(range.since) * 1000 < now - 90 * 86400000) return { ...mapInsights({}, {}, 'unavailable'), limitation: 'outside_retention' };
  const windows: Range[] = [];
  for (let start = Number(range.since); start < Number(range.until);) {
    const end = Math.min(start + 31 * 86400, Number(range.until)); windows.push({ since: String(start), until: String(end) }); start = end;
  }
  if (windows.length === 1) return read(windows[0]);
  const results: AccountInsights[] = [];
  for (let index = 0; index < windows.length; index += 2) results.push(...await Promise.all(windows.slice(index, index + 2).map(read)));
  if (!results.length || results.some(result => result.status !== 'available')) return mapInsights({}, {}, results.some(result => result.status === 'permission_required') ? 'permission_required' : 'unavailable');
  const sum = (values: Array<number | null>) => values.every(value => value !== null) ? values.reduce<number>((total, value) => total + value!, 0) : null;
  const combined = mapInsights({}, {});
  for (const metric of insightMetrics) combined.totals[metric] = ['reach', 'accounts_engaged'].includes(metric) ? null : sum(results.map(result => result.totals[metric]));
  combined.growth.follows = sum(results.map(result => result.growth.follows)); combined.growth.unfollows = sum(results.map(result => result.growth.unfollows));
  combined.growth.net = combined.growth.follows !== null && combined.growth.unfollows !== null ? combined.growth.follows - combined.growth.unfollows : null;
  combined.dailyGrowth = results.flatMap(result => result.dailyGrowth).sort((a, b) => a.at.localeCompare(b.at));
  combined.reach = [...new Map(results.flatMap(result => result.reach).map(point => [point.at, point])).values()].sort((a, b) => a.at.localeCompare(b.at));
  combined.limitation = 'unique_totals_unavailable'; return combined;
}
