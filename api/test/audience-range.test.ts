import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audienceRange } from '../src/profile-audience';

test('API accepts exactly one calendar year and rejects the next millisecond', () => {
  assert.doesNotThrow(() => audienceRange('2025-10-07T12:30:00-03:00', '2026-10-07T12:30:00-03:00'));
  assert.throws(() => audienceRange('2025-10-07T12:30:00-03:00', '2026-10-07T12:30:00.001-03:00'), /1 ano/);
  assert.throws(() => audienceRange('2025-10-07T12:30:00-03:00', '2026-10-08T12:30:00-03:00'), /1 ano/);
});
test('API clamps a leap-day anniversary and retains the selected time', () => {
  assert.doesNotThrow(() => audienceRange('2024-02-29T12:30:00-03:00', '2025-02-28T12:30:00-03:00'));
  assert.throws(() => audienceRange('2024-02-29T12:30:00-03:00', '2025-02-28T12:30:01-03:00'), /1 ano/);
});
test('API preserves exact instants across local midnight and accepts a partial day', () => {
  const start = '2026-10-06T23:45:15-03:00', end = '2026-10-07T01:05:30-03:00';
  const range = audienceRange(start, end);
  assert.equal(range.from.toISOString(), '2026-10-07T02:45:15.000Z');
  assert.equal(range.to.toISOString(), '2026-10-07T04:05:30.000Z');
  assert.doesNotThrow(() => audienceRange(start, start));
});
test('equal-duration comparison stays available for a year containing leap day', () => {
  const start = Date.parse('2023-10-01T03:00:00Z'), end = Date.parse('2024-10-01T02:59:59.999Z');
  const previousFrom = new Date(start - (end - start + 1)).toISOString();
  const previousTo = new Date(start - 1).toISOString();
  assert.doesNotThrow(() => audienceRange(previousFrom, previousTo, new Date(end).toISOString()));
  assert.throws(() => audienceRange('2020-01-01', previousTo, new Date(end).toISOString()), /mesma duração/);
  assert.throws(() => audienceRange(previousFrom, previousTo, '2025-01-01'), /1 ano/);
});
test('API rejects invalid or reversed dates including reversed hours of the same day', () => {
  assert.throws(() => audienceRange('invalid', '2026-10-07'), /período válido/);
  assert.throws(() => audienceRange('2026-10-07T15:00:00Z', '2026-10-07T14:59:59Z'), /período válido/);
});
