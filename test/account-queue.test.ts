import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoQueueService } from '../src/queue.mongo.service';
import type { MongoDatabaseService } from '../src/database.mongo.service';
import type { InstagramService } from '../src/instagram.service';
import { InstagramService as InstagramServiceClass } from '../src/instagram.service';
import type { JevService } from '../src/jev.service';

test('registered accounts and their publications retain separate queue ownership', async () => {
  const inserted: Array<{ kind: string; target: string; account?: string }> = [];
  const database = {
    collection: (name: string) => name === 'jobs' ? {
      findOne: async () => null,
      insertOne: async (job: { kind: string; target: string; account?: string }) => { inserted.push(job); },
    } : name === 'registered_profiles' ? {
      findOne: async (filter: { _id: string }) => ['instagram:alice', 'instagram:bob'].includes(filter._id)
        ? { _id: filter._id } : null,
    } : name === 'posts' ? {
      findOne: async (filter: { _id: string }) => ({ sourceKeys: [`profile:${filter._id === 'post-a' ? 'alice' : 'bob'}`] }),
    } : { findOne: async () => null },
  } as unknown as MongoDatabaseService;
  const queue = new MongoQueueService(database, {} as InstagramService, {} as JevService);

  await queue.enqueue('profile', 'alice');
  await queue.enqueue('profile', 'bob');
  await queue.enqueue('post', 'post-a');
  await queue.enqueue('post', 'post-b');

  assert.deepEqual(inserted.map(job => [job.kind, job.target, job.account]), [
    ['profile', 'alice', 'alice'], ['profile', 'bob', 'bob'],
    ['post', 'post-a', 'alice'], ['post', 'post-b', 'bob'],
  ]);
});

test('recovering a login releases an obsolete BullMQ pause but never clears a login restriction', async () => {
  let pause = true, removed = 0;
  const instagram = { readSessionStatus: async () => pause
    ? { state: 'cooldown', nextRetryAt: new Date(Date.now() + 60000).toISOString() }
    : { state: 'authenticated', nextRetryAt: null } };
  const queue = new MongoQueueService({} as any, instagram as any, {} as any);
  const lane = { getRateLimitTtl: async () => 50000, removeRateLimitKey: async () => { removed++; } };
  await (queue as any).releaseStaleQueuePause(lane);
  assert.equal(removed, 0);
  pause = false;
  await (queue as any).releaseStaleQueuePause(lane);
  assert.equal(removed, 1);
});

test('dispatches another profile even while the first account dispatcher is waiting', { timeout: 3000 }, async t => {
  const sent: string[] = [];
  const updates: any[] = [];
  let release!: () => void;
  let bobSent!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const independentDispatch = new Promise<void>(resolve => { bobSent = resolve; });
  t.after(() => release());
  const profiles = ['alice', 'bob'].map((account, index) => ({ id: `job-${account}`, kind: 'profile',
    target: account, account, priority: 1, state: 'queued', attempts: 0, max_attempts: 5,
    available_at: '2020-01-01T00:00:00.000Z', created_at: `2020-01-0${index + 1}T00:00:00.000Z` }));
  const cursor = (rows: unknown[]) => ({ sort: () => ({ limit: () => ({ toArray: async () => rows }) }) });
  const database = { collection: (name: string) => name === 'registered_profiles' ? {
    find: () => ({ toArray: async () => profiles.map(({ account }) => ({ username: account })) }),
    findOne: async () => ({ enabled: true }),
  } : name === 'jobs' ? {
    find: (filter: { account?: string; kind?: { $in?: string[] } }) => cursor(profiles.filter(row =>
      filter.account === row.account && filter.kind?.$in?.includes('profile'))),
    updateMany: async (filter: unknown) => { updates.push(filter); },
  } : { findOne: async () => ({ _id: 'profile' }) } } as unknown as MongoDatabaseService;
  const instagram = { readSessionStatus: async () => ({ state: 'authenticated', nextRetryAt: null }) } as unknown as InstagramService;
  const queue = new MongoQueueService(database, instagram, {} as JevService);
  const destination = { getJob: async () => null, add: async (_kind: string, data: { id: string }) => {
    sent.push(data.id);
    if (data.id === 'job-bob') bobSent();
  } };
  Object.assign(queue, { queue: destination, analysisQueue: destination, metricsQueue: destination,
    registeredPlan: async () => ({ blocked: new Set(), allowed: new Map(),
      ownerByTarget: new Map(), activeAccounts: new Set(['alice']), paused: new Set() }),
    accountLane: (account: string) => ({ queue: account === 'alice' ? { ...destination,
      getJob: async () => { await held; return null; } } : destination }),
    enqueueDiscovered: async () => undefined });

  const dispatch = queue.dispatch();
  await independentDispatch;
  assert.deepEqual(sent, ['job-bob']);
  release();
  await dispatch;
  assert.deepEqual(sent.sort(), ['job-alice', 'job-bob']);
  assert.ok(updates.some(filter => filter.state === 'queued' &&
    filter.last_error?.$in?.includes('instagram_logins_unavailable')),
  'tasks waiting for all logins must become eligible after one login recovers');
});

test('a paused global session does not stop another registered account from enqueuing comments', async () => {
  const sent: string[] = [];
  const cursor = { sort: () => ({ limit: () => ({ toArray: async () => [] }) }) };
  const database = { collection: (name: string) => name === 'registered_profiles' ? {
    find: () => ({ toArray: async () => [{ username: 'alice' }, { username: 'bob' }] }),
  } : name === 'jobs' ? { find: () => cursor, updateMany: async () => undefined } : {
    findOne: async () => ({ _id: 'profile' }),
  } } as unknown as MongoDatabaseService;
  const queue = new MongoQueueService(database, {} as InstagramService, {} as JevService);
  Object.assign(queue, { queue: {}, analysisQueue: {}, metricsQueue: {},
    registeredPlan: async () => ({ blocked: new Set(),
      allowed: new Map([['post-a', 'comments'], ['post-b', 'comments']]),
      ownerByTarget: new Map([['post-a', 'alice'], ['post-b', 'bob']]), paused: new Set() }),
    pauseMs: (account?: string) => !account || account === 'alice' ? 60_000 : 0,
    enqueue: async (_kind: string, target: string) => { sent.push(target); },
    enqueueDiscovered: async () => { throw new Error('global session is paused'); },
  });
  await queue.dispatch();
  assert.deepEqual(sent, ['post-b']);
});

test('a shared publication is queued under the profile that selected it', async () => {
  const inserted: Array<{ account?: string; target: string }> = [];
  const database = { collection: (name: string) => name === 'jobs' ? {
    findOne: async () => null,
    insertOne: async (job: { account?: string; target: string }) => { inserted.push(job); },
  } : name === 'posts' ? {
    findOne: async () => ({ sourceKeys: ['profile:alice', 'profile:bob'] }),
  } : name === 'registered_profiles' ? {
    findOne: async () => ({ enabled: true }),
  } : { findOne: async () => null } } as unknown as MongoDatabaseService;
  const queue = new MongoQueueService(database, {} as InstagramService, {} as JevService);

  await queue.enqueue('comments', 'shared', '1000', undefined, 'bob');
  assert.deepEqual(inserted.map(job => [job.target, job.account]), [['shared', 'bob']]);
});

test('all profile sessions expose the same login-wide cooldown', async () => {
  const instagram = new InstagramServiceClass({} as any);
  const shared = { state: 'cooldown', nextRetryAt: '2026-10-05T20:00:00.000Z',
    lastError: 'instagram_rate_limited', failures: 1, requestIntervalMs: 20000 };
  Object.assign(instagram, { coordination: { gate: { status: async () => shared } } });
  const mock = { readStatus: async () => ({ state: 'uninitialized', lastError: null }) };
  Object.assign(instagram, { session: mock });
  assert.equal((await instagram.sessionStatus()).state, 'cooldown');
  assert.equal((await instagram.sessionStatus('alice')).nextRetryAt, shared.nextRetryAt);
});

test('paused network jobs stay pending while other profiles and analysis advance, then resume when due', async () => {
  let paused = true;
  const sent: string[] = [];
  const rows = [
    { id: 'alice-profile', account: 'alice', kind: 'profile', target: 'alice' },
    { id: 'alice-metrics', account: 'alice', kind: 'metrics', target: 'alice' },
    { id: 'alice-analysis', account: 'alice', kind: 'analysis', target: 'alice' },
    { id: 'bob-profile', account: 'bob', kind: 'profile', target: 'bob' },
  ];
  const database = { collection: (name: string) => name === 'registered_profiles' ? {
    find: () => ({ toArray: async () => [{ username: 'alice' }, { username: 'bob' }] }),
  } : name === 'jobs' ? {
    updateMany: async () => undefined,
    find: (filter: { account?: string }) => ({ sort: () => ({ limit: () => ({
      toArray: async () => rows.filter(row => row.account === filter.account),
    }) }) }),
  } : { findOne: async () => ({ _id: 'profile' }) } } as unknown as MongoDatabaseService;
  const instagram = { readSessionStatus: async (account?: string) => ({
    state: paused && account === 'alice' ? 'cooldown' : 'authenticated',
    nextRetryAt: account === 'alice' ? new Date(Date.now() + (paused ? 3_600_000 : -1000)).toISOString() : null,
  }) } as unknown as InstagramService;
  const queue = new MongoQueueService(database, instagram, {} as JevService);
  const destination = { getJob: async () => null,
    add: async (_name: string, data: { id: string }) => { sent.push(data.id); } };
  Object.assign(queue, { queue: destination, analysisQueue: destination, metricsQueue: destination,
    registeredPlan: async () => ({ blocked: new Set(), allowed: new Map(), ownerByTarget: new Map() }),
    accountLane: () => ({ queue: destination }), enqueueDiscovered: async () => undefined });
  await queue.dispatch();
  assert.deepEqual(sent.sort(), ['alice-analysis', 'bob-profile']);
  paused = false;
  sent.length = 0;
  await queue.dispatch();
  assert.deepEqual(sent.sort(), rows.map(row => row.id).sort());
});

test('a selected registered post is dispatched despite more than 100 older general jobs', async () => {
  const selected = { _id: 'selected-id', id: 'selected-id', kind: 'reel', target: 'selected',
    state: 'queued', priority: 1, attempts: 0, max_attempts: 5,
    available_at: '2020-01-01T00:00:00Z', created_at: '2020-01-01T00:00:00Z' };
  const dispatched: string[] = [];
  const cursor = (rows: unknown[]) => ({ sort: () => ({ limit: () => ({ toArray: async () => rows }) }) });
  const database = { collection: (name: string) => name === 'registered_profiles' ? {
    find: () => ({ toArray: async () => [{ username: 'santos' }] }),
  } : name === 'jobs' ? {
    find: (filter: { target?: { $in?: string[] } }) => cursor(filter.target?.$in?.includes('selected') ? [selected] : []),
    updateMany: async () => undefined,
    updateOne: async () => undefined,
  } : { findOne: async () => null } } as unknown as MongoDatabaseService;
  const queue = new MongoQueueService(database, {} as InstagramService, {} as JevService);
  const destination = { getJob: async () => null, add: async (_kind: string, job: { id: string }) => {
    dispatched.push(job.id);
  } };
  Object.assign(queue, { queue: destination, analysisQueue: destination, metricsQueue: destination,
    registeredPlan: async () => ({ blocked: new Set(['selected']), allowed: new Map([['selected', 'reel']]),
      ownerByTarget: new Map([['selected', 'santos']]), activeAccounts: new Set(['santos']), paused: new Set() }),
    accountLane: () => ({ queue: destination }), pauseMs: async () => 0,
    enqueue: async () => undefined,
    enqueueDiscovered: async () => undefined });
  await queue.dispatch();
  assert.deepEqual(dispatched, ['selected-id']);
});
