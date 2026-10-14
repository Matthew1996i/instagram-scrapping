import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consolidateBrand } from '../src/brand-audience';
const range = { from: new Date('2026-10-06T03:00:00Z'), to: new Date('2026-10-07T02:59:59.999Z') };
const comment = (id: string, username: string, shortcode: string) => ({ id, username, shortcode, text: 'Qual o valor?', createdAt: '2026-10-06T15:00:00Z', question: true });
const classification = (id: string, sentiment: string, booking = 'no', topic = 'none') => ({ id, sentiment, pricing: 'yes', booking, contact: 'no', topic, createdAt: '2026-10-06T15:00:00Z' });
test('brand deduplicates shared comments and people, excludes all brand accounts and preserves classification evidence', () => {
  const shared = comment('shared', 'Client', 'post1');
  const result = consolidateBrand([
    { username: 'unit_a', data: { comments: [shared, comment('second', 'client', 'post2'), comment('owner', 'UNIT_B', 'post1')],
      analysis: { status: 'completed', comments: [classification('shared', 'positive'), classification('second', 'negative', 'yes', 'services'), classification('owner', 'positive')] } } },
    { username: 'unit_b', data: { comments: [shared, comment('third', 'other', 'post3')],
      analysis: { status: 'completed', comments: [classification('shared', 'positive'), classification('third', 'neutral')] } } },
  ] as never, ['unit_a', 'unit_b'], range);
  assert.equal(result.comments.length, 3); assert.equal(result.people.unique, 2); assert.equal(result.people.recurrent, 1);
  assert.equal(result.totals.posts, 3); assert.equal(result.heatmap[0].day, 2); assert.equal(result.heatmap[0].hour, 12);
  assert.equal(result.heatmap[0].count, 3);
  assert.deepEqual(result.comments.find(item => item.id === 'shared')?.units, ['unit_a', 'unit_b']);
  assert.deepEqual(result.analysis.sentiment, { positive: 1, negative: 1, neutral: 1, unclear: 0 });
  assert.equal(result.analysis.signals.intent, 3); assert.equal(result.analysis.signals.booking, 1);
  assert.equal(result.analysis.topics?.services, 1); assert.equal(result.analysis.status, 'completed');
});
test('missing classifications never become a completed brand analysis or invented topic zeros', () => {
  const result = consolidateBrand([{ username: 'unit_a', data: { comments: [comment('missing', 'client', 'post')],
    analysis: { status: 'failed', comments: [] } } }] as never, ['unit_a'], range);
  assert.equal(result.totals.comments, 1); assert.equal(result.analysis.status, 'failed'); assert.equal(result.analysis.topics, undefined);
});
test('topic failure preserves complete core sentiment and intent while allowing topic recovery', () => {
  const result = consolidateBrand([{ username: 'unit_a', data: { comments: [comment('one', 'client', 'post')],
    analysis: { status: 'completed', topicsStatus: 'failed', comments: [classification('one', 'negative', 'yes', undefined)] } } }] as never, ['unit_a'], range);
  assert.equal(result.analysis.status, 'completed'); assert.equal(result.analysis.sentiment.negative, 1);
  assert.equal(result.analysis.signals.booking, 1); assert.equal(result.analysis.topicsStatus, 'failed');
  assert.equal(result.analysis.topics, undefined);
});
