import test from 'node:test';
import assert from 'node:assert/strict';
import { performanceRatio } from '../src/shared/account-performance';
test('account ratios use unique engaged accounts and actual reach, preserving real zeros', () => {
  assert.equal(performanceRatio(7, 151, 100)?.toFixed(2), '4.64');
  assert.equal(performanceRatio(417, 151)?.toFixed(2), '2.76');
  assert.equal(performanceRatio(0, 151, 100), 0);
});
test('missing or invalid metrics never become a misleading rate', () => {
  for (const denominator of [0, null, undefined, -1, Infinity]) assert.equal(performanceRatio(7, denominator), null);
  for (const numerator of [null, undefined, -1, NaN]) assert.equal(performanceRatio(numerator, 151), null);
});
