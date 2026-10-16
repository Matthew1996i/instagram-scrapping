import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyFollowerGrowth, dailyGrowthRanges } from '../src/daily-follower-growth';
const range = (from: string, to: string) => ({ since: String(Date.parse(from) / 1000), until: String(Date.parse(to) / 1000) });
const total = { follows: 5, unfollows: 2, net: 3 };
const response = (follows: number, unfollows: number) => ({ data: [{ name: 'follows_and_unfollows', total_value: { breakdowns: [
  { dimension_keys: ['follow_type'], results: [{ dimension_values: ['FOLLOWER'], value: follows }, { dimension_values: ['NON_FOLLOWER'], value: unfollows }] },
] } }] });

test('daily windows preserve selected bounds and split at Sao Paulo midnight without overlap', () => {
  const selection = range('2026-10-01T15:00:00Z', '2026-10-03T12:00:00Z');
  const windows = dailyGrowthRanges(selection);
  assert.equal(windows.length, 3); assert.equal(windows[0].since, selection.since);
  assert.equal(windows[0].until, String(Date.parse('2026-10-02T03:00:00Z') / 1000));
  assert.equal(windows[1].since, windows[0].until); assert.equal(windows[2].since, windows[1].until);
  assert.equal(windows[2].until, selection.until);
});

test('daily points use separate Instagram responses and leave failed days unknown instead of zero', async () => {
  let calls = 0;
  const points = await dailyFollowerGrowth(range('2026-10-01T03:00:00Z', '2026-10-04T03:00:00Z'), total,
    async () => { const day = ++calls; if (day === 2) throw Error('temporarily unavailable'); return response(day, 0); });
  assert.equal(points.length, 3); assert.deepEqual(points.map(point => point.follows), [1, null, 3]);
  assert.deepEqual(points.map(point => point.unfollows), [0, null, 0]);
  assert.equal(points[1].net, null);
});

test('single-day selections reuse the matching native response and unavailable metrics cause no extra calls', async () => {
  let calls = 0; const read = async () => { calls++; return response(5, 2); };
  const selection = range('2026-10-01T03:00:00Z', '2026-10-02T03:00:00Z');
  const points = await dailyFollowerGrowth(selection, total, read);
  assert.equal(points[0].follows, 5); assert.equal(points[0].unfollows, 2); assert.equal(calls, 0);
  assert.deepEqual(await dailyFollowerGrowth(selection, { follows: null, unfollows: null, net: null }, read), []);
  assert.equal(calls, 0);
});

test('daily collection limits concurrent Instagram calls to four', async () => {
  let active = 0, peak = 0;
  const points = await dailyFollowerGrowth(range('2026-10-01T03:00:00Z', '2026-10-10T03:00:00Z'), total, async () => {
    peak = Math.max(peak, ++active); await new Promise(resolve => setTimeout(resolve, 2)); active--; return response(0, 0);
  });
  assert.equal(points.length, 9); assert.equal(peak, 4);
});
