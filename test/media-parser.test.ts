import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractHomeFeedLinks, extractTimelineLinks, shortcodeToMediaId } from '../src/media-parser';

test('extracts post and reel URLs from the profile timeline response', () => {
  const payload = { data: { xdt_api__v1__feed__user_timeline_graphql_connection: { edges: [
    { node: { code: 'C_abc', product_type: 'feed' } },
    { node: { code: 'D-xyz', product_type: 'clips' } },
    { node: { code: '../unsafe', product_type: 'feed' } },
  ] } } };
  assert.deepEqual(extractTimelineLinks(payload), [
    { shortcode: 'C_abc', type: 'post', url: 'https://www.instagram.com/p/C_abc/' },
    { shortcode: 'D-xyz', type: 'reel', url: 'https://www.instagram.com/reel/D-xyz/' },
  ]);
});

test('converts a shortcode to the numeric Instagram media ID', () => {
  assert.equal(shortcodeToMediaId('DdHyaYAifb6'), '3983374110243288826');
  assert.throws(() => shortcodeToMediaId('../unsafe'));
});

test('extracts media from scrolled home feed GraphQL pages', () => {
  const payload = { data: { xdt_api__v1__feed__timeline__connection: { edges: [
    { node: { explore_story: { media: { code: 'ABC', product_type: 'feed' } } } },
    { node: { media: { code: 'DEF', product_type: 'clips' } } },
    { node: { suggested_users: {} } },
  ] } } };
  assert.deepEqual(extractHomeFeedLinks(payload).map((item) => item.type), ['post', 'reel']);
});
