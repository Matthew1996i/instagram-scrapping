import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareFollowerChange, followerChanges } from '../src/services/profiles/follower-changes';
test('fewer losses are positive, more losses negative, and gains use the opposite comparison', () => {
  const better = compareFollowerChange(10, 13, true);
  assert.equal(better.tone, 'gain'); assert.ok(Math.abs(better.percent! - 23.076923) < .001);
  assert.equal(compareFollowerChange(13, 10, true).tone, 'loss');
  assert.equal(compareFollowerChange(13, 10).tone, 'gain');
  assert.equal(compareFollowerChange(10, 13).tone, 'loss');
  assert.deepEqual(compareFollowerChange(10, undefined), { tone: 'neutral', percent: null });
  assert.deepEqual(compareFollowerChange(10, 0), { tone: 'gain', percent: null });
  assert.deepEqual(compareFollowerChange(0, 0, true), { tone: 'neutral', percent: 0 });
});
const point = (day: number, followers: number) => ({ capturedAt: `2026-10-${String(day).padStart(2, '0')}T00:00:00Z`, followers, following: null, posts: null });
test('separates observed gains and losses and uses the first measured count as percentage base', () => {
  assert.deepEqual(followerChanges([point(3, 115), point(1, 100), point(2, 120)], 0, Infinity), { gained: 20, lost: 5, gainPercent: 20, lossPercent: 5 });
  assert.equal(followerChanges([point(1, 100)], 0, Infinity), null);
  assert.equal(followerChanges([point(1, 0), point(2, 10)], 0, Infinity)?.gainPercent, null);
  assert.equal(followerChanges([point(1, 100), point(2, 120)], Date.parse('2026-10-02'), Infinity), null);
});
