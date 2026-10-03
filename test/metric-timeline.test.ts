import { test } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from '../web/node_modules/dayjs';
import { timelinePoints } from '../web/src/components/metrics/timeline-points';

test('retains every same-day follower observation in chronological order', () => {
  const earlier = '2026-10-02T12:14:43.375Z';
  const later = '2026-10-02T13:20:11.203Z';
  const history = [
    { capturedAt: later, followers: 333849, following: 138, posts: 1378 },
    { capturedAt: earlier, followers: 333837, following: 138, posts: 1378 },
  ];
  const points = timelinePoints(history, dayjs(earlier).startOf('day'), dayjs(earlier).startOf('day'));
  assert.deepEqual(points.map(point => [point.capturedAt, point.followers]), [
    [earlier, 333837], [later, 333849],
  ]);
});
