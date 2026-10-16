import test from 'node:test';
import assert from 'node:assert/strict';
import { followerGrowthRate } from '../src/shared/follower-growth-rate';
test('growth estimates use the inferred opening balance and preserve gains, losses and neutral values', () => {
  assert.equal(followerGrowthRate(110, 10, 101, 100), 10);
  assert.equal(followerGrowthRate(90, -10, 101, 100), -10);
  assert.equal(followerGrowthRate(100, 0, 101, 100), 0);
});
test('historic or unavailable opening balances never produce a misleading growth percentage', () => {
  assert.equal(followerGrowthRate(110, 10, 99, 100), null);
  assert.equal(followerGrowthRate(10, 10, 101, 100), null);
  assert.equal(followerGrowthRate(null, 10, 101, 100), null);
  assert.equal(followerGrowthRate(10, null, 101, 100), null);
});
