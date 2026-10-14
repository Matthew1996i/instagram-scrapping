import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterComments } from '../src/components/audience/comment-filters';
const items = [{ id: 'a', shortcode: 'post-a' }, { id: 'b', shortcode: 'post-b' }];
const evidence = [
  { id: 'a', createdAt: '', sentiment: 'positive' as const, pricing: 'yes', booking: 'no', contact: 'yes' },
  { id: 'b', createdAt: '', sentiment: 'negative' as const, pricing: 'no', booking: 'yes', contact: 'no' },
];
test('filters sentiment and intention locally while preserving associated publication', () => {
  assert.deepEqual(filterComments(items, evidence, { sentiment: 'positive' }), [items[0]]);
  assert.deepEqual(filterComments(items, evidence, { intent: 'booking' }), [items[1]]);
  assert.deepEqual(filterComments(items, evidence, { sentiment: 'positive', intent: 'booking' }), []);
  assert.deepEqual(filterComments(items, evidence, { intent: 'contact' }), [items[0]]);
  assert.equal(filterComments(items, evidence, {}), items);
  assert.deepEqual(filterComments(items, undefined, { intent: 'pricing' }), []);
});
