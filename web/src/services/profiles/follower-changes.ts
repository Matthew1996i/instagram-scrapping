import type { Metric } from './profiles.types';

export const compareFollowerChange = (current: number | undefined, previous: number | undefined, lowerIsBetter = false) => {
  if (current === undefined || previous === undefined) return { tone: 'neutral' as const, percent: null };
  const improvement = (current - previous) * (lowerIsBetter ? -1 : 1);
  return { tone: improvement > 0 ? 'gain' as const : improvement < 0 ? 'loss' as const : 'neutral' as const,
    percent: previous > 0 ? Math.abs(improvement / previous * 100) : improvement === 0 ? 0 : null };
};

export const followerChanges = (history: Metric[], from: number, to: number) => {
  const points = history.filter(point => point.followers !== null && Date.parse(point.capturedAt) >= from && Date.parse(point.capturedAt) <= to)
    .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  if (points.length < 2 || points[0].capturedAt === points.at(-1)?.capturedAt) return null;
  let gained = 0, lost = 0;
  for (let index = 1; index < points.length; index++) {
    const difference = points[index].followers! - points[index - 1].followers!;
    if (difference > 0) gained += difference;
    else lost -= difference;
  }
  const initial = points[0].followers!;
  return { gained, lost, gainPercent: initial > 0 ? gained / initial * 100 : null, lossPercent: initial > 0 ? lost / initial * 100 : null };
};
