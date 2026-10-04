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

test('partial refresh retains initial fields, while explicit false and zero still update them', () => {
  const partial: Profile = { ...complete, fullName: undefined, imageUrl: null, description: null,
    biography: null, externalUrl: null,
    isPrivate: undefined, isVerified: null, counts: { followers: null, following: null, posts: 11 },
    fetchedAt: '2026-10-03T01:00:00Z' };
  const saved = preserveProfileDiscovery(partial, { ...complete, biography: 'Saved bio', externalUrl: 'https://example.com' });
  assert.equal(saved.description, complete.description);
  assert.equal(saved.biography, 'Saved bio');
  assert.equal(saved.externalUrl, 'https://example.com');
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

test('empty or invalid profile fields preserve prior values and valid changes replace them', () => {
  const previous = { ...complete, biography: 'Original', externalUrl: 'https://example.com', category: 'Health' };
  const broken = preserveProfileDiscovery({ ...complete, biography: '  ', description: '',
    externalUrl: 'javascript:alert(1)', imageUrl: 'broken', fullName: '', category: null }, previous);
  assert.equal(broken.biography, 'Original');
  assert.equal(broken.description, complete.description);
  assert.equal(broken.externalUrl, previous.externalUrl);
  assert.equal(broken.imageUrl, complete.imageUrl);
  assert.equal(broken.fullName, complete.fullName);
  const changed = preserveProfileDiscovery({ ...complete, biography: 'Updated',
    externalUrl: 'https://example.org', fullName: 'New name' }, previous);
  assert.equal(changed.biography, 'Updated');
  assert.equal(changed.fullName, 'New name');
  assert.equal(changed.externalUrl, 'https://example.org');
});

test('a saved first metric is visible before publication discovery creates a profile snapshot', async () => {
  const database = { models: {
    registrations: { find: () => ({ sort: () => ({ lean: async () => [registration] }) }) },
    profiles: { find: () => ({ lean: async () => [] }) },
    metrics: { findOne: () => ({ sort: () => ({ lean: async () => ({ capturedAt: complete.fetchedAt,
      ...complete.counts }) }) }) },
  }, collection: () => ({ find: () => ({ toArray: async () => [] }) }) } as unknown as MongoDatabaseService;
  const [profile] = await new MongoMonitoringService(database, {} as MongoQueueService).registeredProfiles();
  assert.equal(profile.snapshot?.counts.followers, 100);
  assert.equal(hasInitialProfile(profile), true);
});
