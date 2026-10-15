import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performanceRows, publicationPerformance } from '../src/publication-performance';
import type { ReadDatabaseService } from '../src/read-database.service';
const range = { from: new Date('2026-10-01T12:00:00Z'), to: new Date('2026-10-02T12:00:00Z') };
test('all-time ranking includes older publications, uses latest totals and returns only the top ten', async () => {
  const posts = Array.from({ length: 12 }, (_, index) => ({ shortcode: String(index),
    media: { publishedAt: '2025-01-01T00:00:00Z' },
    metricsHistory: [{ fetchedAt: '2026-10-03T00:00:00Z', metrics: { likeCount: index * 10, commentCount: 1 } }],
  }));
  const database = { collection: () => ({ aggregate: () => ({ toArray: async () => posts }) }) } as unknown as ReadDatabaseService;
  const rows = await publicationPerformance(database, 'profile', { from: new Date(0), to: new Date('2026-10-14') }, true);
  assert.equal(rows.length, 10); assert.equal(rows[0].shortcode, '11'); assert.equal(rows[0].interactions, 111);
  assert.equal(performanceRows(posts, range).length, 0);
});
test('publication performance respects exact selected hours and ignores later observations', () => {
  const posts = [{ shortcode: 'a', media: { publishedAt: range.from.toISOString() }, metricsHistory: [
    { fetchedAt: '2026-10-01T14:00:00Z', metrics: { likeCount: 10, commentCount: 4 } },
    { fetchedAt: '2026-10-03T14:00:00Z', metrics: { likeCount: 100, commentCount: 40 } },
  ] }, { shortcode: 'b', media: { publishedAt: '2026-10-01T11:59:59Z' } }];
  const rows = performanceRows(posts, range);
  assert.equal(rows.length, 1); assert.equal(rows[0].interactions, 14); assert.equal(rows[0].history.length, 1);
});
test('unknown metrics stay unavailable instead of becoming zero or using future totals', () => {
  const rows = performanceRows([{ shortcode: 'a', lastSeen: '2026-10-03T00:00:00Z', media: { publishedAt: range.from.toISOString(), metrics: { likeCount: 100, commentCount: 50 } } }], range);
  assert.equal(rows[0].interactions, null); assert.equal(rows[0].likes, null);
});
