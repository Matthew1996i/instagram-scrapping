import { test } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import { timelinePoints } from '../src/components/metrics/timeline-points';

test('retains every same-day follower observation in chronological order', () => {
  const earlier = '2026-10-02T12:14:43.375Z';
  const later = '2026-10-02T13:20:11.203Z';
  const history = [
    { capturedAt: later, followers: 333849, following: 138, posts: 1378 },
    { capturedAt: earlier, followers: 333837, following: 138, posts: 1378 },
  ];
  const points = timelinePoints(history, dayjs(earlier).startOf('day'), dayjs(earlier).endOf('day'));
  assert.deepEqual(points.map(point => [point.capturedAt, point.followers]), [
    [earlier, 333837], [later, 333849],
  ]);
});


test('follower observations respect the exact start and end hour without changing the selected day', () => {
  const start = dayjs('2026-10-07T23:00:00-03:00'), end = dayjs('2026-10-07T23:30:00-03:00');
  const history = ['2026-10-08T01:59:59Z', '2026-10-08T02:00:00Z', '2026-10-08T02:30:00Z', '2026-10-08T02:30:01Z']
    .map(capturedAt => ({ capturedAt, followers: 100, following: 10, posts: 2 }));
  const points = timelinePoints(history, start.tz('America/Sao_Paulo'), end.tz('America/Sao_Paulo'));
  assert.deepEqual(points.map(point => point.capturedAt), ['2026-10-08T02:00:00Z', '2026-10-08T02:30:00Z']);
});
