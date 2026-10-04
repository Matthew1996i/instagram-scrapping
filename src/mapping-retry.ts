import { createHash } from 'node:crypto';
import type { CommentsResult } from './instagram.types';

export type MappingRetry = { fingerprint: string; stalledAttempts: number };

export function mappingRetry(comments: CommentsResult, expected: number | null,
  previous?: MappingRetry): MappingRetry & { delaySeconds: number } {
  const coverage = (value: CommentsResult['coverage']) => ({
    status: value.status, collected: value.collected, cursor: value.nextCursor,
    threads: Object.entries(value.threads ?? {}).sort(([a], [b]) => a.localeCompare(b))
      .map(([id, thread]) => [id, thread.complete, thread.nextCursor, thread.cursorName]),
  });
  const fingerprint = createHash('sha256').update(JSON.stringify({ expected,
    comments: coverage(comments.coverage), replies: coverage(comments.repliesCoverage) })).digest('hex');
  const stalledAttempts = previous?.fingerprint === fingerprint ? Math.min(previous.stalledAttempts + 1, 10) : 0;
  const hasCursor = comments.repliesCoverage.reason === 'turn_budget_exhausted' ||
    !!comments.coverage.nextCursor || Object.values(comments.repliesCoverage.threads ?? {})
    .some(thread => !thread.complete && !!thread.nextCursor);
  // A cursor is useful only when it actually advances. Never requeue the same
  // inaccessible reply at full speed, and never declare missing data complete.
  const delaySeconds = stalledAttempts ? Math.min(300 * 2 ** stalledAttempts, 21_600) : hasCursor ? 0 : 300;
  return { fingerprint, stalledAttempts, delaySeconds };
}
