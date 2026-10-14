import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MonitoringReadService } from '../src/monitoring-read.service';
import type { ReadDatabaseService } from '../src/read-database.service';
import type { Profile } from '../src/instagram.types';

const registration = { username: 'alice', source: 'instagram' as const, enabled: true,
  next_run_at: '2026-10-03T02:00:00Z', updated_at: '2026-10-03T01:00:00Z' };
const complete: Profile = { username: 'alice', url: 'https://www.instagram.com/alice/',
  title: 'Alice', description: 'Profile', fullName: 'Alice', imageUrl: 'https://example.invalid/photo.jpg',
  isPrivate: false, isVerified: false, counts: { followers: 100, following: 8, posts: 10 },
  fetchedAt: '2026-10-02T12:00:00Z', links: [] };

test('cards recover already stored initial fields when a newer snapshot omits them', async () => {
  const database = { models: {
    analyses: { find: () => ({ lean: async () => [] }) },
    registrations: { find: () => ({ sort: () => ({ lean: async () => [registration] }) }) },
    profiles: { find: () => ({ lean: async () => [{ username: 'alice', fetchedAt: '2026-10-03T01:00:00Z',
      imageUrl: complete.imageUrl, counts: { followers: null, following: null, posts: 11 } }] }) },
    metrics: { findOne: () => ({ sort: () => ({ lean: async () => ({ capturedAt: complete.fetchedAt,
      ...complete.counts }) }) }) },
  }, collection: () => ({ find: () => ({ toArray: async () => [{ username: 'alice',
    fullName: 'Alice', isVerified: false, isPrivate: false }] }) }) } as unknown as ReadDatabaseService;
  const service = new MonitoringReadService(database);
  const [profile] = await service.registeredProfiles();
  assert.equal(profile.snapshot?.fullName, 'Alice');
  assert.deepEqual(profile.snapshot?.counts, { followers: 100, following: 8, posts: 11 });
});

test('a saved first metric is visible before publication discovery creates a profile snapshot', async () => {
  const database = { models: {
    analyses: { find: () => ({ lean: async () => [] }) },
    registrations: { find: () => ({ sort: () => ({ lean: async () => [registration] }) }) },
    profiles: { find: () => ({ lean: async () => [] }) },
    metrics: { findOne: () => ({ sort: () => ({ lean: async () => ({ capturedAt: complete.fetchedAt,
      ...complete.counts }) }) }) },
  }, collection: () => ({ find: () => ({ toArray: async () => [] }) }) } as unknown as ReadDatabaseService;
  const [profile] = await new MonitoringReadService(database).registeredProfiles();
  assert.equal(profile.snapshot?.counts.followers, 100);
  assert.equal(profile.snapshot?.counts.following, 8);
  assert.equal(profile.snapshot?.counts.posts, 10);
});

test('read-only profile listing reuses a completed response for navigation', async () => {
  const previous = process.env.API_READ_ONLY;
  process.env.API_READ_ONLY = 'true';
  let queries = 0;
  const database = { models: { registrations: { find: () => {
    queries++;
    return { sort: () => ({ lean: async () => [] }) };
  } } } } as unknown as ReadDatabaseService;
  try {
    const service = new MonitoringReadService(database);
    assert.deepEqual(await service.registeredProfiles(), []);
    assert.deepEqual(await service.registeredProfiles(), []);
    assert.equal(queries, 1);
  } finally {
    if (previous === undefined) delete process.env.API_READ_ONLY;
    else process.env.API_READ_ONLY = previous;
  }
});
