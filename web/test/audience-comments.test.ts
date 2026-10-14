import { test } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { commentPoints } from '../src/components/metrics/comment-points';
import { loadedCellData } from '../src/components/audience/cell-data';
import type { ProfileAudience } from '../src/services/profiles/profiles.types';
dayjs.extend(utc); dayjs.extend(timezone);

test('comment line counts full São Paulo days and excludes timestamps outside the selection', () => {
  const day = dayjs.tz('2026-10-06', 'America/Sao_Paulo');
  const result = commentPoints([
    { createdAt: '2026-10-06T02:59:59.999Z' }, { createdAt: '2026-10-06T03:00:00Z' },
    { createdAt: '2026-10-07T02:59:59.999Z' }, { createdAt: '2026-10-07T03:00:00Z' },
  ], day, day.endOf('day'));
  assert.equal(result.length, 1); assert.equal(result[0].comments, 2);
});

test('modal uses only the selected weekday/hour and its already loaded sentiment', () => {
  const comments = [{ id: 'one', username: 'client1', text: 'Gostei', shortcode: 'p', createdAt: '2026-10-06T15:00:00Z' },
    { id: 'two', username: 'client2', text: 'Onde?', shortcode: 'p', createdAt: '2026-10-06T15:59:59Z' },
    { id: 'other_hour', username: 'client3', text: 'Qual valor?', shortcode: 'p', createdAt: '2026-10-06T16:00:00Z' }];
  const data = { from: '2026-10-01T03:00:00Z', to: '2026-10-08T02:59:59.999Z', comments,
    analysis: { status: 'completed', comments: comments.map((comment, index) => ({ id: comment.id,
      createdAt: comment.createdAt, pricing: 'no', booking: 'no', contact: index === 1 ? 'yes' : 'no',
      sentiment: index === 0 ? 'positive' : 'neutral' })) } } as ProfileAudience;
  const result = loadedCellData(data, { day: 2, hour: 12 })!;
  assert.equal(result.total, 2); assert.deepEqual(result.items.map(comment => comment.id), ['two', 'one']);
  assert.deepEqual(result.analysis.sentiment, { positive: 1, neutral: 1, negative: 0, unclear: 0 });
  assert.equal(result.analysis.signals.contact, 1);
  assert.equal(loadedCellData({ ...data, comments: undefined }, { day: 2, hour: 12 }), null);
});

test('daily sentiment uses only public comment IDs and keeps neutral comments in the total', () => {
  const day = dayjs.tz('2026-10-06', 'America/Sao_Paulo');
  const comments = ['positive', 'negative', 'neutral', 'unclear'].map(id => ({ id, createdAt: '2026-10-07T02:59:59.999Z' }));
  const points = commentPoints(comments, day, day.add(1, 'day'), [
    ...comments.map(comment => ({ id: comment.id, sentiment: comment.id })),
    { id: 'owner-reply', sentiment: 'positive' },
  ]);
  assert.deepEqual(points.map(({ comments, positive, negative }) => ({ comments, positive, negative })), [
    { comments: 4, positive: 1, negative: 1 }, { comments: 0, positive: 0, negative: 0 },
  ]);
  assert.equal(commentPoints(comments, day, day.endOf('day'))[0].positive, null);
  assert.equal(commentPoints(comments, day, day.endOf('day'), [{ id: 'positive', sentiment: 'positive' }])[0].negative, null);
});


test('comment totals and sentiments exclude records outside selected hours on the same day', () => {
  const start = dayjs.tz('2026-10-07 23:00:00', 'America/Sao_Paulo');
  const end = dayjs.tz('2026-10-07 23:30:00', 'America/Sao_Paulo');
  const comments = ['2026-10-08T01:59:59Z', '2026-10-08T02:00:00Z', '2026-10-08T02:30:00Z', '2026-10-08T02:30:01Z']
    .map((createdAt, index) => ({ id: String(index), createdAt }));
  const points = commentPoints(comments, start, end, comments.map(comment => ({ id: comment.id, sentiment: 'positive' })));
  assert.equal(points.length, 1);
  assert.equal(points[0].comments, 2);
  assert.equal(points[0].positive, 2);
  assert.ok(points[0].time >= start.valueOf() && points[0].time <= end.valueOf());
});
