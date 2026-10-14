import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMonitoringService } from '../src/monitoring.mongo.service';

const matches = (row: any, filter: any): boolean => Object.entries(filter).every(([key, value]: any) => {
  if (key === '$or') return value.some((part: any) => matches(row, part));
  if (value && typeof value === 'object') {
    if ('$exists' in value) return (row[key] !== undefined) === value.$exists;
    if ('$lte' in value) return row[key] <= value.$lte;
    if ('$ne' in value) return row[key] !== value.$ne;
  }
  return row[key] === value;
});

const fixture = () => {
  const row: any = { _id: 'instagram:alice', username: 'alice', source: 'instagram', enabled: true,
    next_run_at: '2026-01-01T00:00:00.000Z', initial_message_id: 'shared-generation' };
  const events = new Map<string, string>();
  const monitors: any[] = [];
  const queued: Array<{ kind: string; target: string }> = [];
  let failDiscovery = false;
  const registrations = {
    find: (filter: any) => ({ sort: () => ({ limit: () => ({ lean: async () =>
      matches(row, filter) ? [{ ...row }] : [] }) }) }),
    findOne: (filter: any) => ({ lean: async () => matches(row, filter) ? { ...row } : null }),
    updateOne: async (filter: any, change: any) => {
      if (!matches(row, filter)) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(row, change.$set);
      for (const key of Object.keys(change.$unset ?? {})) delete row[key];
      return { matchedCount: 1, modifiedCount: 1 };
    },
  };
  const database = { models: { registrations, metrics: { findOne: () => ({ sort: () => ({
    lean: async () => null,
  }) }) } }, collection: (name: string) => name === 'profiles'
    ? { findOne: async () => ({ profileMappedAt: '2026-01-01T00:00:00.000Z' }) }
    : name === 'social_snapshots' ? { find: () => ({ toArray: async () => [] }) }
      : { findOne: async () => ({ _id: 'feed' }),
        updateOne: async (filter: any, change: any) => {
          const monitor = monitors.find(item => matches(item, filter));
          if (monitor) Object.assign(monitor, change.$set);
        },
        find: (filter: any) => ({ sort: () => ({ limit: () => ({ toArray: async () =>
          monitors.filter(monitor => matches(monitor, filter)).map(monitor => ({ ...monitor })) }) }) }) } };
  const emitter = { emit: async (event: any, id: string) => {
    if (failDiscovery && event.type === 'profile.refresh_requested') throw new Error('outbox unavailable');
    if (!events.has(id)) events.set(id, event.type);
  } };
  const queue = { enqueue: async (kind: string, target: string) => { queued.push({ kind, target }); } };
  const service = () => new MongoMonitoringService(database as any, queue as any, emitter as any);
  return { row, events, monitors, queued, service, setFailure: (value: boolean) => { failDiscovery = value; } };
};

test('two scheduler replicas claim one shared profile once per due slot', async () => {
  const { row, events, service } = fixture();
  await Promise.all([service().schedule(), service().schedule()]);
  assert.deepEqual([...events.values()].sort(), ['metrics.requested', 'profile.refresh_requested']);
  assert.ok(row.next_run_at > new Date().toISOString());
  assert.equal(row.scheduling_owner, undefined);
  assert.equal(row.scheduling_lease_until, undefined);
});

test('failed outbox write retries the same slot without duplicating its first emitted event', async () => {
  const { row, events, service, setFailure } = fixture();
  const originalDue = row.next_run_at;
  const scheduler = service();
  setFailure(true);
  await assert.rejects(scheduler.schedule(), /outbox unavailable/);
  assert.equal(row.next_run_at, originalDue);
  assert.equal(row.scheduling_owner, undefined);
  assert.equal(events.size, 1);
  setFailure(false);
  await scheduler.schedule();
  assert.equal(events.size, 2);
  assert.ok(row.next_run_at > originalDue);
});

test('an abandoned schedule lease blocks a replica only until expiry', async () => {
  const { row, events, service } = fixture();
  row.scheduling_owner = 'dead-process';
  row.scheduling_lease_until = new Date(Date.now() + 60_000).toISOString();
  await service().schedule();
  assert.equal(events.size, 0);
  row.scheduling_lease_until = '2026-01-01T00:00:00.000Z';
  await service().schedule();
  assert.equal(events.size, 2);
});

test('scraper control cannot mutate a subscription-managed shared profile', async () => {
  const { row, service } = fixture();
  row.subscription_managed = true;
  await assert.rejects(service().removeRegisteredProfile('ALICE'), /workspace subscriptions/);
  await assert.rejects(service().registerProfile({ source: 'instagram', username: '@Alice', enabled: false }),
    /workspace subscriptions/);
  await assert.rejects(service().registerProfile({ source: 'instagram', username: 'alice' }),
    /workspace subscriptions/);
  assert.equal(row.enabled, true);
});

test('removing an operator profile retains its canonical record and collection checkpoint', async () => {
  const { row, service } = fixture();
  let cancelled: string | undefined;
  row.initial_mapping_state = 'complete';
  const scheduler = service();
  Object.assign(scheduler, { queue: { cancelProfileJobs: async (name: string) => { cancelled = name; } } });
  Object.assign((scheduler as any).database, { collection: () => ({ updateOne: async () => ({}) }) });
  await scheduler.removeRegisteredProfile('ALICE');
  assert.equal(row.enabled, false);
  assert.equal(row.initial_mapping_state, 'complete');
  assert.equal(row.initial_message_id, 'shared-generation');
  assert.equal(cancelled, 'alice');
});

const profileMonitor = (username: string) => ({ _id: `profile:${username}`, id: `${username}-monitor`,
  kind: 'profile', username, enabled: true, interval_seconds: 3600, item_limit: 50,
  next_run_at: '2026-01-01T00:00:00.000Z' });

test('shared canonical registration owns periodic discovery even when its API monitor is also due', async () => {
  const { row, monitors, queued, events, service } = fixture();
  row.subscription_managed = true;
  monitors.push(profileMonitor('alice'));
  await service().schedule();
  assert.deepEqual([...events.values()].sort(), ['metrics.requested', 'profile.refresh_requested']);
  assert.deepEqual(queued, []);
  assert.equal(monitors[0].enabled, true);
  assert.ok(monitors[0].next_run_at > new Date().toISOString());
});

test('a shared monitor cannot repeat completed discovery before the canonical next collection slot', async () => {
  const { row, monitors, queued, events, service } = fixture();
  row.subscription_managed = true;
  const scheduler = service();
  await scheduler.schedule(); // The first discovery could have finished before this later monitor tick.
  monitors.push(profileMonitor('alice'));
  await scheduler.schedule();
  assert.equal(events.size, 2);
  assert.deepEqual(queued, []);
});

test('shared monitors preserve opt-in relationship collection while legacy monitors still collect profiles', async () => {
  const { row, monitors, queued, events, service } = fixture();
  row.subscription_managed = true;
  monitors.push({ ...profileMonitor('alice'), observeFollowers: true }, profileMonitor('legacy'));
  await service().schedule();
  assert.deepEqual([...events.values()].sort(), ['metrics.requested', 'profile.refresh_requested']);
  assert.deepEqual(queued, [{ kind: 'social', target: 'alice' }, { kind: 'profile', target: 'legacy' }]);
});

test('an inactive shared canonical profile cannot collect through a stale enabled monitor', async () => {
  const { row, monitors, queued, events, service } = fixture();
  row.subscription_managed = true;
  row.enabled = false;
  monitors.push({ ...profileMonitor('alice'), observeFollowers: true });
  await service().schedule();
  assert.equal(events.size, 0);
  assert.deepEqual(queued, []);
});
