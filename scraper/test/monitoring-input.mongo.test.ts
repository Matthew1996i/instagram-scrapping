import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monitoringInput } from '../src/monitoring-input';
import { MongoMonitoringService } from '../src/monitoring.mongo.service';

test('follower observation is an explicit boolean opt-in', () => {
  const base = { username: 'ipr.blefaroplastia', intervalSeconds: 86400, limit: 100 };
  assert.equal(monitoringInput(base).observeFollowers, undefined);
  assert.equal(monitoringInput({ ...base, observeFollowers: true }).observeFollowers, true);
  assert.equal(monitoringInput({ ...base, observeFollowers: false }).observeFollowers, false);
  assert.throws(() => monitoringInput({ ...base, observeFollowers: 'false' }));
});

test('registering an existing profile preserves its persisted next collection time', async () => {
  let update: any;
  const registrations = {
    updateOne: async (_filter: unknown, operation: unknown) => { update = operation; },
    findOne: () => ({ lean: async () => ({ username: 'ipr.blefaroplastia',
      next_run_at: '2026-10-02T16:00:00.000Z' }) }),
  };
  const database = { models: { registrations, profiles: { findOne: () => ({ lean: async () => ({
    isPrivate: false, isVerified: false, counts: { followers: 100 },
  }) }) } } };
  const queued: string[] = [];
  const queue = { enqueue: async (kind: string) => { queued.push(kind); }, prioritizeRegisteredPosts: async () => undefined,
    enqueueInitialAnalysis: async () => undefined };
  const service = new MongoMonitoringService(database as any, queue as any);
  await service.registerProfile({ source: 'instagram', username: 'ipr.blefaroplastia' });
  assert.equal(update.$set.next_run_at, undefined);
  assert.ok(update.$setOnInsert.next_run_at);
  assert.equal(queued[0], 'metrics');
});

test('startup restores the metric schedule from the last dedicated reading', async () => {
  const updates: Array<{ next_run_at: string }> = [];
  const registrations = {
    find: () => ({ lean: async () => [{ _id: 'instagram:example', username: 'example',
      next_run_at: '2099-01-01T00:00:00.000Z' }] }),
    updateOne: async (_filter: unknown, update: { $set: { next_run_at: string } }) => {
      updates.push(update.$set);
    },
  };
  const metrics = { findOne: (filter: unknown) => {
    assert.deepEqual(filter, { username: 'example', source: { $exists: false } });
    return { sort: () => ({ lean: async () => ({ capturedAt: '2026-10-02T14:30:00.000Z' }) }) };
  } };
  const service = new MongoMonitoringService({ models: { registrations, metrics } } as any, {} as any);
  Object.assign(service, { schedule: async () => undefined });
  await service.onApplicationBootstrap();
  await service.onModuleDestroy();
  assert.deepEqual(updates, [{ next_run_at: '2026-10-02T15:30:00.000Z' }]);
});

test('hourly scheduling revisits profiles even after discovery was marked complete', async () => {
  const emitted: string[] = [];
  const registrations = {
    find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [{
      _id: 'instagram:example', username: 'example', next_run_at: '2026-10-01T00:00:00.000Z',
    }] }) }) }),
    updateOne: async () => ({ modifiedCount: 1 }),
  };
  const database = {
    models: { registrations, metrics: { findOne: () => ({ sort: () => ({ lean: async () => ({
      capturedAt: new Date().toISOString(),
    }) }) }) } },
    collection: (name: string) => name === 'profiles'
      ? { findOne: async () => ({ discoveryComplete: true, profileMappedAt: '2026-10-01T00:00:00.000Z' }) }
      : { findOne: async () => ({ _id: 'feed' }), find: () => ({ sort: () => ({ limit: () => ({ toArray: async () => [] }) }) }) },
  };
  const service = new MongoMonitoringService(database as any, {} as any,
    { emit: async ({ type }: { type: string }) => { emitted.push(type); } } as any);
  await service.schedule();
  assert.deepEqual(emitted, ['profile.refresh_requested']);
});
