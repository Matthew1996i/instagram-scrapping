import type { Metrics } from './instagram.types';
import { captureHash } from './capture-deduplication';
import { publicationReady, type PublicationState } from './publication-readiness';

export const mappingMetricKeys = ['likeCount', 'commentCount', 'shareCount', 'viewCount',
  'playCount', 'repostCount', 'saveCount'] as const;
export type MetricDifference = { field: typeof mappingMetricKeys[number];
  stored: number | null; observed: number; reason: 'missing' | 'changed' };
export function comparePostMetrics(stored?: Partial<Metrics> | null, observed?: Partial<Metrics> | null) {
  const differences: MetricDifference[] = [];
  const unavailable: Array<typeof mappingMetricKeys[number]> = [];
  const valid = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
  for (const field of mappingMetricKeys) {
    const before = stored?.[field]; const after = observed?.[field];
    if (!valid(after)) { unavailable.push(field); continue; }
    if (!valid(before) || before !== after) differences.push({ field, stored: valid(before) ? before : null,
      observed: after, reason: valid(before) ? 'changed' : 'missing' });
  }
  return { differences, unavailable, equal: differences.length === 0 && unavailable.length === 0 };
}

export function mergeKnownMetrics(previous?: Partial<Metrics> | null, current?: Partial<Metrics> | null): Metrics {
  const merged: Metrics = { likeCount: null, commentCount: null, shareCount: null, viewCount: null,
    playCount: null, repostCount: null, saveCount: null, ...previous };
  for (const key of mappingMetricKeys) if (Number.isSafeInteger(current?.[key]) && Number(current?.[key]) >= 0)
    merged[key] = current![key]!;
  return merged;
}

export type MappingCheckpoint = { version: 1; status: 'complete'; completedAt: string;
  contentHash: string; metrics: Metrics; storedComments: number;
  unavailableMetrics: Array<typeof mappingMetricKeys[number]>;
  commentsComplete: true; repliesComplete: true };
export function completeMappingCheckpoint(post: PublicationState, storedComments: number,
  at: string): MappingCheckpoint | null {
  if (!publicationReady(post, storedComments)) return null;
  const metrics = mergeKnownMetrics(null, post.media?.metrics);
  return { version: 1, status: 'complete', completedAt: at,
    contentHash: captureHash({ media: post.media, coverage: post.coverage, storedComments }),
    metrics, storedComments, unavailableMetrics: comparePostMetrics(metrics, metrics).unavailable,
    commentsComplete: true, repliesComplete: true };
}
