import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comparePostMetrics, completeMappingCheckpoint, mergeKnownMetrics } from '../src/post-mapping';

test('divergence distinguishes new counters, changed counters and unavailable counters', () => {
  const result = comparePostMetrics({ likeCount: 10, commentCount: 5, shareCount: 2, viewCount: 100 },
    { likeCount: 10, commentCount: 6, shareCount: null, viewCount: 0, repostCount: 1 });
  assert.deepEqual(result.differences, [
    { field: 'commentCount', stored: 5, observed: 6, reason: 'changed' },
    { field: 'viewCount', stored: 100, observed: 0, reason: 'changed' },
    { field: 'repostCount', stored: null, observed: 1, reason: 'missing' },
  ]);
  assert.ok(result.unavailable.includes('shareCount'));
  assert.equal(result.equal, false);
  const merged = mergeKnownMetrics({ likeCount: 10, shareCount: 2 }, { likeCount: null, shareCount: -1 });
  assert.equal(merged.likeCount, 10); assert.equal(merged.shareCount, 2);
});

test('mapping checkpoint requires exhausted comments and replies plus actual persisted comments', () => {
  const post = { media: { imageUrl: 'https://cdn.example/photo', metrics: { commentCount: 3 } },
    coverage: { comments: { status: 'complete' as const, collected: 3 }, replies: { status: 'complete' as const } } };
  assert.equal(completeMappingCheckpoint(post, 2, 'now'), null);
  assert.equal(completeMappingCheckpoint({ ...post, coverage: { ...post.coverage,
    replies: { status: 'partial' } } }, 3, 'now'), null);
  const checkpoint = completeMappingCheckpoint(post, 3, 'now');
  assert.equal(checkpoint?.status, 'complete');
  assert.equal(checkpoint?.storedComments, 3);
  assert.ok(checkpoint?.unavailableMetrics.includes('shareCount'));
});

test('a complete metric comparison only considers valid exact counters', () => {
  const metrics = { likeCount: 1, commentCount: 2, shareCount: 3, viewCount: 4,
    playCount: 5, repostCount: 6, saveCount: 7 };
  assert.equal(comparePostMetrics(metrics, { ...metrics }).equal, true);
  assert.equal(comparePostMetrics(metrics, { ...metrics, likeCount: NaN }).equal, false);
});
