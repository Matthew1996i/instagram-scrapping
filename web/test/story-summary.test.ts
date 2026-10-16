import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeStories } from '../src/shared/story-summary';
import type { ConnectedStory } from '../src/services/connections/stories.types';
const story = (views: number | null): ConnectedStory => ({ id: '1', caption: '', type: 'IMAGE', publishedAt: null, imageUrl: null, source: 'history', collectedAt: '',
  metrics: { views, reach: 3, replies: 0, shares: null, total_interactions: null, profile_visits: null, follows: null, forward: 1, back: 0, exits: 0, next: null } });
test('stories report complete totals and averages while preserving genuine zeros', () => {
  const summary = summarizeStories([story(10), story(20)]);
  assert.equal(summary.count, 2); assert.equal(summary.views, 30); assert.equal(summary.averageViews, 15);
  assert.equal(summary.replies, 0); assert.equal(summary.reach, 6);
});
test('missing metrics never produce incomplete totals or fabricated zero averages', () => {
  assert.equal(summarizeStories([story(10), story(null)]).views, null);
  assert.equal(summarizeStories([story(10), story(null)]).averageViews, null);
  assert.equal(summarizeStories([]).count, 0); assert.equal(summarizeStories([]).views, null);
});
