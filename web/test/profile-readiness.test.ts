import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasInitialProfile } from '../src/services/profiles/profile-readiness';
import type { Registration } from '../src/services/profiles/profiles.types';

const registration: Registration = { username: 'alice', source: 'instagram', enabled: true,
  next_run_at: '2026-10-03T02:00:00Z', updated_at: '2026-10-03T01:00:00Z' };
const complete = { username: 'alice', url: 'https://www.instagram.com/alice/',
  title: 'Alice', description: 'Profile', fullName: 'Alice', imageUrl: 'https://example.invalid/photo.jpg',
  isPrivate: false, isVerified: false, counts: { followers: 100, following: 8, posts: 10 },
  fetchedAt: '2026-10-02T12:00:00Z', links: [] };

test('initial metrics display without waiting for photo or profile metadata', () => {
  assert.equal(hasInitialProfile(registration), false);
  assert.equal(hasInitialProfile({ ...registration, snapshot: { fetchedAt: complete.fetchedAt,
    imageUrl: complete.imageUrl, counts: { followers: 100 } } }), false);
  assert.equal(hasInitialProfile({ ...registration, snapshot: complete }), true);
  assert.equal(hasInitialProfile({ ...registration, snapshot: { ...complete,
    counts: { followers: 100 } } }), false);
  assert.equal(hasInitialProfile({ ...registration, snapshot: { ...complete, imageUrl: null,
    isPrivate: null, isVerified: null } }), true);
});
