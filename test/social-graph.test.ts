import assert from 'node:assert/strict';
import { test } from 'node:test';
import { profileCounts, profileDetails, profileUser, relationshipAccounts } from '../src/social-graph';

test('reads only the requested profile counts from a profile response', () => {
  const response = { data: { xdt_api__v1__users__web_profile_info: { user: {
    username: 'ipr.blefaroplastia', edge_followed_by: { count: 1234 }, edge_follow: { count: 95 },
  } } } };
  assert.deepEqual(profileCounts(response, 'ipr.blefaroplastia'), { followers: 1234, following: 95 });
  assert.deepEqual(profileCounts(response, 'other'), { followers: null, following: null });
});

test('reads visibility and verification only from the requested profile', () => {
  const response = { data: { user: { username: 'example', is_private: true, is_verified: true } } };
  assert.deepEqual({ isPrivate: profileDetails(response, 'example')?.isPrivate,
    isVerified: profileDetails(response, 'example')?.isVerified }, { isPrivate: true, isVerified: true });
  assert.equal(profileDetails(response, 'other'), null);
});

test('uses the same nested profile response for metadata, identity and counts', () => {
  const response = { data: { xdt_api__v1__users__web_profile_info: { user: {
    id: '123', username: 'example', is_private: true, is_verified: true,
    edge_followed_by: { count: 42 }, edge_follow: { count: 3 },
  } } } };
  assert.equal(profileUser(response).id, '123');
  assert.deepEqual(profileCounts(response, 'example'), { followers: 42, following: 3 });
  assert.deepEqual({ isPrivate: profileDetails(response, 'example')?.isPrivate,
    isVerified: profileDetails(response, 'example')?.isVerified }, { isPrivate: true, isVerified: true });
});

test('extracts follower identities without confusing the following list', () => {
  const response = { data: { user: {
    edge_followed_by: { edges: [{ node: { id: '123', username: 'Ana', full_name: 'Ana' } }] },
    edge_follow: { edges: [{ node: { id: '456', username: 'Bia' } }] },
  } } };
  assert.deepEqual(relationshipAccounts(response, 'followers').map(a => a.username), ['ana']);
  assert.deepEqual(relationshipAccounts(response, 'following').map(a => a.username), ['bia']);
});

test('deduplicates paginated friendship users and rejects malformed usernames', () => {
  const response = { users: [
    { pk: '11', username: 'Maria' }, { pk: '11', username: 'Maria' }, { pk: '12', username: 'bad name' },
  ] };
  assert.deepEqual(relationshipAccounts(response, 'followers').map(a => a.username), ['maria']);
});
