import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audienceKpis, currentFollowers, publicationKpis } from '../src/services/profiles/profile-kpis';
import type { Metric, ProfileDashboard } from '../src/services/profiles/profiles.types';

const from = Date.parse('2026-10-01T00:00:00Z'), to = Date.parse('2026-10-07T23:59:59Z');
const row = (capturedAt: string, followers: number | null): Metric => ({ capturedAt, followers, following: 12, posts: 8 });

test('audience variation uses chronological valid observations within the selected period', () => {
  const kpis = audienceKpis([row('2026-10-07T12:00:00Z', 110), row('2026-10-01T12:00:00Z', 100),
    row('2026-09-30T12:00:00Z', 10), row('2026-10-02T12:00:00Z', null)], from, to);
  assert.equal(kpis.growth, 10);
  assert.equal(kpis.growthPercent, 10);
  assert.equal(kpis.followers, 110);
  assert.equal(kpis.observations, 2);
});

test('one observation and unknown metrics never produce a fabricated growth', () => {
  assert.equal(audienceKpis([row('2026-10-07T12:00:00Z', 100)], from, to).growth, null);
  assert.equal(audienceKpis([], from, to).followers, null);
  assert.equal(audienceKpis([row('invalid', 10)], from, to).growth, null);
});

test('declining followers and a zero baseline have accurate absolute changes', () => {
  assert.equal(audienceKpis([row('2026-10-01T12:00:00Z', 110), row('2026-10-07T12:00:00Z', 100)], from, to).growth, -10);
  const kpis = audienceKpis([row('2026-10-01T12:00:00Z', 0), row('2026-10-07T12:00:00Z', 10)], from, to);
  assert.equal(kpis.growth, 10); assert.equal(kpis.growthPercent, null);
});

test('latest current followers come from the newer snapshot or metric', () => {
  const history = [row('2026-10-07T12:00:00Z', 110)];
  assert.equal(currentFollowers({ history, snapshot: { fetchedAt: '2026-10-07T13:00:00Z', counts: { followers: 120 } } }), 120);
  assert.equal(currentFollowers({ history, snapshot: { fetchedAt: '2026-10-06T13:00:00Z', counts: { followers: 90 } } }), 110);
});

const data: ProfileDashboard = { types: [], totals: {
  publications: 3, complete: 1, paired: 2, interactions: 40,
  likeCount: 30, likeCountKnown: 2, commentCount: 10, commentCountKnown: 2,
  shareCount: 0, shareCountKnown: 1, viewCount: 0, viewCountKnown: 0,
} };

test('engagement uses only publications with both metrics and the current follower denominator', () => {
  const kpis = publicationKpis(data, 1000);
  assert.equal(kpis.engagement, 2); assert.equal(kpis.sample, 2);
  assert.equal(kpis.shares, 0); assert.equal(kpis.views, null);
});

test('uncollected data and zero followers keep engagement unavailable', () => {
  assert.equal(publicationKpis(data, 0).engagement, null);
  assert.equal(publicationKpis(data, null).engagement, null);
  assert.equal(publicationKpis({ totals: null, types: [] }, 100).likes, null);
});
