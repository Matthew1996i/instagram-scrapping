import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preserveProfileDiscovery } from '../src/mongo-projection';
import { MongoMonitoringService } from '../src/monitoring.mongo.service';
import type { MongoDatabaseService } from '../src/database.mongo.service';
import type { MongoQueueService } from '../src/queue.mongo.service';
import type { Profile } from '../src/instagram.types';
import { hasInitialProfile } from '../web/src/services/profiles/profile-readiness';
import type { Registration } from '../web/src/services/profiles/profiles.types';

const registration: Registration = { username: 'alice', source: 'instagram', enabled: true,
  next_run_at: '2026-10-03T02:00:00Z', updated_at: '2026-10-03T01:00:00Z' };
const complete: Profile = { username: 'alice', url: 'https://www.instagram.com/alice/',
  title: 'Alice', description: 'Profile', fullName: 'Alice', imageUrl: 'https://example.invalid/photo.jpg',
  isPrivate: false, isVerified: false, counts: { followers: 100, following: 8, posts: 10 },
  fetchedAt: '2026-10-02T12:00:00Z', links: [] };

test('first registration stays locked until initial profile information is available', () => {
  assert.equal(hasInitialProfile(registration), false);
  assert.equal(hasInitialProfile({ ...registration, snapshot: { fetchedAt: complete.fetchedAt,
    imageUrl: complete.imageUrl, counts: { followers: 100 } } }), false);
  assert.equal(hasInitialProfile({ ...registration, snapshot: complete }), true);
  assert.equal(hasInitialProfile({ ...registration, snapshot: { ...complete,
    counts: { followers: 100 } } }), false);
  assert.equal(hasInitialProfile({ ...registration, snapshot: { ...complete, imageUrl: null } }), false);
});

test('partial refresh retains initial fields, while explicit false and zero still update them', () => {
  const partial: Profile = { ...complete, fullName: undefined, imageUrl: null,
    isPrivate: undefined, isVerified: null, counts: { followers: null, following: null, posts: 11 },
    fetchedAt: '2026-10-03T01:00:00Z' };
  const saved = preserveProfileDiscovery(partial, complete);
  assert.equal(saved.fullName, 'Alice');
  assert.equal(saved.imageUrl, complete.imageUrl);
  assert.deepEqual(saved.counts, { followers: 100, following: 8, posts: 11 });
  assert.equal(hasInitialProfile({ ...registration, snapshot: saved }), true);
  const changed = preserveProfileDiscovery({ ...saved, isVerified: false, isPrivate: false,
    counts: { followers: 0, following: 0, posts: 0 } }, { ...complete, isVerified: true, isPrivate: true });
  assert.equal(changed.isVerified, false);
  assert.equal(changed.isPrivate, false);
  assert.equal(changed.counts?.followers, 0);
});

test('cards recover already stored initial fields when a newer snapshot omits them', async () => {
  const database = { models: {
    registrations: { find: () => ({ sort: () => ({ lean: async () => [registration] }) }) },
    profiles: { find: () => ({ lean: async () => [{ username: 'alice', fetchedAt: '2026-10-03T01:00:00Z',
      imageUrl: complete.imageUrl, counts: { followers: null, following: null, posts: 11 } }] }) },
    metrics: { findOne: () => ({ sort: () => ({ lean: async () => ({ capturedAt: complete.fetchedAt,
      ...complete.counts }) }) }) },
  }, collection: () => ({ find: () => ({ toArray: async () => [{ username: 'alice',
    fullName: 'Alice', isVerified: false, isPrivate: false }] }) }) } as unknown as MongoDatabaseService;
  const service = new MongoMonitoringService(database, {} as MongoQueueService);
  const [profile] = await service.registeredProfiles();
  assert.equal(profile.snapshot?.fullName, 'Alice');
  assert.deepEqual(profile.snapshot?.counts, { followers: 100, following: 8, posts: 11 });
  assert.equal(hasInitialProfile(profile), true);
});
