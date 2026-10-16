import test from 'node:test';
import assert from 'node:assert/strict';
import { mapStoryMetrics } from '../src/story-insights';
test('story insights retain real zero and reject unavailable or malformed values', () => {
  const metrics = mapStoryMetrics({ data: [{ name: 'views', values: [{ value: 0 }] }, { name: 'reach', total_value: { value: 5 } }, { name: 'replies', total_value: { value: '3' } }] }, {});
  assert.equal(metrics.views, 0); assert.equal(metrics.reach, 5); assert.equal(metrics.replies, null); assert.equal(metrics.forward, null);
});
test('story navigation resolves the requested dimension rather than its position', () => {
  const metrics = mapStoryMetrics({}, { data: [{ name: 'navigation', total_value: { breakdowns: [{ dimension_keys: ['media_product_type', 'story_navigation_action_type'], results: [
    { dimension_values: ['STORY', 'tap_forward'], value: 8 }, { dimension_values: ['STORY', 'tap_back'], value: 0 },
    { dimension_values: ['STORY', 'tap_exit'], value: 2 }, { dimension_values: ['STORY', 'swipe_forward'], value: 1 },
  ] }] } }] });
  assert.equal(metrics.forward, 8); assert.equal(metrics.back, 0); assert.equal(metrics.exits, 2); assert.equal(metrics.next, 1);
});
