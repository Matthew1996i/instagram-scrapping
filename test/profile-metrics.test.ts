import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportedPostCount, metricCollectionDue, nextMetricAt, dedicatedMetricFilter } from '../src/profile-metrics';

test('reads reported post total from profile metadata without confusing follower counts', () => {
  assert.equal(reportedPostCount('334K Followers, 142 Following, 1,378 Posts - See Instagram photos'), 1378);
  assert.equal(reportedPostCount('334 mil seguidores, 142 seguindo, 1.378 publicações'), 1378);
  assert.equal(reportedPostCount('334K seguidores, seguindo 142, 1,378 posts — Veja as fotos'), 1378);
  assert.equal(reportedPostCount('No public count available'), null);
});

test('a persisted follower reading prevents a queued restart job from collecting again', () => {
  const now = Date.parse('2026-10-02T15:30:00.000Z');
  assert.equal(metricCollectionDue('2026-10-02T14:56:00.000Z', now), false);
  assert.equal(metricCollectionDue('2026-10-02T14:20:00.000Z', now), true);
  assert.equal(metricCollectionDue(undefined, now), true);
  assert.equal(nextMetricAt('2026-10-02T14:56:00.000Z', now), '2026-10-02T15:56:00.000Z');
  assert.deepEqual(dedicatedMetricFilter('example'), { username: 'example', source: { $exists: false } });
});
