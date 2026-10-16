import { mapFollowerGrowth, type FollowerGrowth, type GrowthResponse } from './follower-growth';
export type GrowthPoint = FollowerGrowth & { at: string };
type Range = { since: string; until: string };
export function dailyGrowthRanges(range: Range): Range[] {
  const end = Number(range.until), windows: Range[] = [];
  for (let start = Number(range.since); start < end && windows.length < 32;) {
    // Dashboard dates use Sao Paulo, whose current offset is UTC-3.
    const nextMidnight = (Math.floor((start - 10800) / 86400) + 1) * 86400 + 10800;
    const until = Math.min(nextMidnight, end);
    windows.push({ since: String(start), until: String(until) }); start = until;
  }
  return windows;
}
export async function dailyFollowerGrowth(range: Range, total: FollowerGrowth,
  read: (range: Range, signal: AbortSignal) => Promise<GrowthResponse>): Promise<GrowthPoint[]> {
  if (total.follows === null && total.unfollows === null) return [];
  const windows = dailyGrowthRanges(range);
  if (windows.length === 1) return [{ at: new Date(Number(range.since) * 1000).toISOString(), ...total }];
  const points: GrowthPoint[] = [], signal = AbortSignal.timeout(12_000);
  for (let index = 0; index < windows.length; index += 4) {
    const batch = await Promise.all(windows.slice(index, index + 4).map(async window => {
      const result = signal.aborted ? {} : await read(window, signal).catch(() => ({}));
      return { at: new Date(Number(window.since) * 1000).toISOString(), ...mapFollowerGrowth(result) };
    }));
    points.push(...batch);
  }
  return points;
}
