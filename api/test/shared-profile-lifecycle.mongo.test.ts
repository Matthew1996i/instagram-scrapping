import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, type Db, type Document } from 'mongodb';
import { ProfileSubscriptionsService } from '../src/profile-subscriptions.service';
import { RegistrationsController } from '../src/registrations.controller';
import { migrateProfileSubscriptions } from '../src/profile-subscription-migration';
import type { RegistrationDatabaseService } from '../src/registration-database.service';
import type { ProfileEvent, ProfileEventsService } from '../src/profile-events.service';
import type { IdentityRequest } from '../src/identity.guard';
import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { withProfileLifecycleLock } from '../src/profile-lifecycle-lock';
import { WorkspaceSubscriptionCleanupService } from '../src/workspace-subscription-cleanup.service';
import { workspaceDeletionFences } from '../src/deleted-workspace-fence';

const uri = process.env.SHARED_PROFILE_TEST_MONGO_URI;
const collection = (db: Db, name: string) => db.collection<Document & { _id: string }>(name);
const withoutRevision = (row: Document | null) => {
  const { subscription_revision: _revision, ...rest } = row || {};
  return rest;
};
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(finish => { resolve = finish; });
  return { promise, resolve };
};
type MongoHook = (name: string, method: string, args: unknown[], run: () => unknown) => unknown;
const intercepted = (db: Db, hook: MongoHook): Db => new Proxy(db, { get(target, key) {
  if (key === 'collection') return (name: string) => {
    const original = target.collection(name);
    return new Proxy(original, { get(row, method) {
      const value = Reflect.get(row, method);
      return typeof value === 'function' ? (...args: unknown[]) => hook(name, String(method), args, () => value.apply(row, args)) : value;
    } });
  };
  const value = Reflect.get(target, key);
  return typeof value === 'function' ? value.bind(target) : value;
} });
const waitForPause = (paused: Promise<void>) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Expected database pause was not reached')), 3000);
  void paused.then(() => { clearTimeout(timer); resolve(); });
});
const cleanupWithFeed = async (db: Db, subscriptions: ProfileSubscriptionsService, rows: Array<{ id: string; deletedAt: string }>) => {
  const previous = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = new URL(String(input)), after = url.searchParams.get('afterId'), afterTime = url.searchParams.get('afterTime');
    assert.equal(url.pathname, '/internal/workspaces/deleted');
    return new Response(JSON.stringify({ workspaces: rows.filter(row => !afterTime || row.deletedAt > afterTime
      || row.deletedAt === afterTime && row.id > (after || '')), limit: 100 }),
      { headers: { 'Content-Type': 'application/json' } });
  };
  try { await new WorkspaceSubscriptionCleanupService({ database: db } as RegistrationDatabaseService, subscriptions).flush(); }
  finally { globalThis.fetch = previous; }
};
const request = (workspaceId: string): IdentityRequest => ({
  identity: { id: `owner-${workspaceId}`, email: `${workspaceId}@example.test`, name: workspaceId,
    workspace: { id: workspaceId, ownerId: `owner-${workspaceId}`, name: workspaceId,
      grants: [{ permissions: ['profiles:view', 'profiles:create', 'profiles:update', 'profiles:delete'], profiles: null }] } },
  method: 'POST', headers: {}, params: {}, query: {},
});
const fixture = (db: Db) => {
  const events: ProfileEvent[] = [];
  const store = { database: db } as RegistrationDatabaseService;
  const subscriptions = new ProfileSubscriptionsService(store,
    { persist: async (event: ProfileEvent) => { events.push(event); } } as ProfileEventsService);
  const controller = new RegistrationsController(store, subscriptions);
  const enable = (workspace: string, username: string) => controller.save(request(workspace), { username, enabled: true }, process.env.API_KEY);
  const pause = (workspace: string, username: string) => controller.save(request(workspace), { username, enabled: false }, process.env.API_KEY);
  const remove = (workspace: string, username: string) => controller.remove(request(workspace), username, process.env.API_KEY);
  return { subscriptions, controller, events, enable, pause, remove };
};

test('shared profile lifecycle against isolated Mongo database', { skip: !uri, timeout: 60_000 }, async context => {
  const client = new MongoClient(uri!, { maxPoolSize: 5, serverSelectionTimeoutMS: 3000, timeoutMS: 5000 });
  const databaseName = `shared_profile_lifecycle_test_${randomUUID().replaceAll('-', '')}`;
  const oldKey = process.env.API_KEY, oldReadOnly = process.env.API_READ_ONLY;
  process.env.API_KEY = 'isolated-lifecycle-test-key'; process.env.API_READ_ONLY = 'false';
  context.after(async () => {
    try { await client.db(databaseName).dropDatabase(); } finally {
      await client.close();
      if (oldKey === undefined) delete process.env.API_KEY; else process.env.API_KEY = oldKey;
      if (oldReadOnly === undefined) delete process.env.API_READ_ONLY; else process.env.API_READ_ONLY = oldReadOnly;
    }
  });
  await client.connect();
  const db = client.db(databaseName);
  await collection(db, 'profile_subscriptions').createIndex({ workspace_id: 1, username: 1 }, { unique: true });
  await collection(db, 'profile_subscriptions').createIndex({ username: 1, enabled: 1 });

  await context.test('concurrent normalized registrations share one canonical profile, generation and event', async () => {
    const { enable, events } = fixture(db);
    const views = await Promise.all([enable('first', ' @Alice '), enable('second', 'ALICE')]);
    assert.deepEqual(views.map(view => { assert.ok('username' in view); return view.username; }), ['alice', 'alice']);
    assert.equal(await collection(db, 'registered_profiles').countDocuments({ username: 'alice' }), 1);
    assert.equal(await collection(db, 'profile_subscriptions').countDocuments({ username: 'alice', enabled: true }), 2);
    const canonical = await collection(db, 'registered_profiles').findOne({ _id: 'instagram:alice' });
    assert.equal(canonical?.enabled, true); assert.equal(canonical?.subscription_managed, true);
    assert.equal(canonical?.owner_id, undefined); assert.equal(canonical?.workspace_id, undefined);
    assert.equal(events.length, 1); assert.equal(events[0].type, 'profile_added');
    assert.equal(events[0].messageId, canonical?.initial_message_id);
    assert.equal(await collection(db, 'profile_lifecycle_locks').countDocuments({ _id: 'alice' }), 0);
  });

  await context.test('corrected aliases reuse mapped history and retire an existing empty duplicate', async () => {
    const value = fixture(db), canonical = 'mapped.original', alias = 'mappedcurrent';
    await value.enable('alias-first', canonical);
    await value.controller.correctUsername(request('alias-first'), canonical, { username: alias }, process.env.API_KEY);
    await collection(db, 'registered_profiles').updateOne({ _id: `instagram:${canonical}` },
      { $set: { initial_mapping_state: 'complete', initial_mapping_completed_at: '2026-01-01T00:00:00.000Z' } });
    const snapshot = { _id: canonical, username: canonical, instagramId: 'existing-account', counts: { followers: 1234 } };
    await collection(db, 'profiles').insertOne(snapshot);
    const added = await value.enable('alias-second', alias);
    assert.equal(added.username, canonical);
    assert.equal(added.initial_mapping_state, 'complete');
    assert.equal(await collection(db, 'registered_profiles').countDocuments({ _id: `instagram:${alias}` }), 0);
    assert.equal(value.events.filter(event => event.type === 'profile_added').length, 1);
    await collection(db, 'registered_profiles').insertOne({ _id: `instagram:${alias}`, username: alias, source: 'instagram', enabled: true });
    await collection(db, 'profile_subscriptions').insertOne({ _id: `alias-third:instagram:${alias}`, workspace_id: 'alias-third',
      username: alias, source: 'instagram', enabled: true, owner_id: 'owner-alias-third' });
    const repaired = await value.enable('alias-third', alias);
    assert.equal(repaired.username, canonical);
    assert.equal((await collection(db, 'registered_profiles').findOne({ _id: `instagram:${alias}` }))?.enabled, false);
    assert.ok((await collection(db, 'profile_subscriptions').findOne({ _id: `alias-third:instagram:${alias}` }))?.deleted_at);
    assert.equal(await collection(db, 'profile_subscriptions').countDocuments({ username: canonical, enabled: true }), 3);
    assert.deepEqual(await collection(db, 'profiles').findOne({ _id: canonical }), snapshot);
    assert.equal(value.events.filter(event => event.type === 'profile_added').length, 1);
  });

  await context.test('extra subscribers leave completed and running mapping state and jobs untouched', async () => {
    for (const state of ['complete', 'running']) {
      const username = `mapping_${state}`, { enable, events } = fixture(db);
      await enable('first', username);
      const saved = { initial_mapping_state: state, initial_mapping_owner: 'active-worker',
        initial_mapping_lease_until: '2099-01-01T00:00:00.000Z', initial_message_consumed_at: '2026-01-01T00:00:00.000Z',
        initial_mapping_completed_at: '2026-01-01T00:00:00.000Z', next_run_at: '2099-01-01T01:00:00.000Z' };
      await collection(db, 'registered_profiles').updateOne({ _id: `instagram:${username}` }, { $set: saved });
      await collection(db, 'jobs').insertOne({ _id: `job:${username}`, kind: 'profile', account: username, state: 'running' });
      const before = await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` });
      await Promise.all([enable('second', username), enable('third', username), enable('first', username)]);
      assert.deepEqual(withoutRevision(await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` })), withoutRevision(before));
      assert.equal((await collection(db, 'jobs').findOne({ _id: `job:${username}` }))?.state, 'running');
      assert.equal(events.length, 1);
    }
  });

  await context.test('local pause or delete preserves other demand; last deletion stops work and preserves captures for reuse', async () => {
    const username = 'shared_history', { enable, pause, remove, events } = fixture(db);
    await Promise.all([enable('first', username), enable('second', username)]);
    await collection(db, 'registered_profiles').updateOne({ _id: `instagram:${username}` },
      { $set: { initial_mapping_state: 'complete', initial_mapping_completed_at: '2026-01-01T00:00:00.000Z' } });
    await collection(db, 'monitors').updateOne({ _id: `profile:${username}` }, { $set: { enabled: true, updated_at: 'unchanged', nextRunAt: '2099-01-01' } }, { upsert: true });
    await collection(db, 'jobs').insertMany([
      { _id: 'shared-job', account: username, kind: 'profile', state: 'queued' },
      { _id: 'shared-target-job', target: username, kind: 'metrics', state: 'queued' },
      { _id: 'other-job', account: 'unrelated', kind: 'profile', state: 'queued' },
      { _id: 'shared-running', account: username, kind: 'profile', state: 'running' },
    ]);
    const capture = { _id: `capture:${username}`, username, counts: { followers: 1234 }, capturedAt: '2026-01-01T00:00:00.000Z' };
    await collection(db, 'profiles').insertOne({ _id: username, discoveryComplete: true });
    await collection(db, 'metrics').insertOne(capture);
    const canonicalBefore = await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` });
    const jobsBefore = await collection(db, 'jobs').find({ account: username }).sort({ _id: 1 }).toArray();
    await pause('first', username); await remove('first', username);
    assert.deepEqual(withoutRevision(await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` })), withoutRevision(canonicalBefore));
    assert.deepEqual(await collection(db, 'jobs').find({ account: username }).sort({ _id: 1 }).toArray(), jobsBefore);
    assert.equal((await collection(db, 'monitors').findOne({ _id: `profile:${username}` }))?.nextRunAt, '2099-01-01');
    assert.equal((await collection(db, 'monitors').findOne({ _id: `profile:${username}` }))?.enabled, true);
    assert.equal(events.length, 1);
    await remove('second', username);
    assert.equal((await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` }))?.enabled, false);
    assert.equal((await collection(db, 'monitors').findOne({ _id: `profile:${username}` }))?.enabled, false);
    assert.equal((await collection(db, 'jobs').findOne({ _id: 'shared-job' }))?.state, 'queued');
    assert.equal((await collection(db, 'jobs').findOne({ _id: 'shared-target-job' }))?.state, 'queued');
    assert.equal((await collection(db, 'jobs').findOne({ _id: 'other-job' }))?.state, 'queued');
    assert.equal((await collection(db, 'jobs').findOne({ _id: 'shared-running' }))?.state, 'running');
    assert.deepEqual(await collection(db, 'metrics').findOne({ _id: capture._id }), capture);
    assert.equal(events.filter(event => event.type === 'profile_removed').length, 1);
    await enable('third', username);
    const resumed = await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` });
    assert.equal(resumed?.enabled, true); assert.equal(resumed?.initial_mapping_state, 'complete');
    assert.equal(resumed?.initial_mapping_completed_at, canonicalBefore?.initial_mapping_completed_at);
    assert.equal(resumed?.created_at, canonicalBefore?.created_at);
    assert.deepEqual(await collection(db, 'metrics').findOne({ _id: capture._id }), capture);
    assert.equal(await collection(db, 'profiles').countDocuments({ _id: username }), 1);
  });

  await context.test('concurrent last removal and new subscription reconcile global demand consistently', async () => {
    const { enable, remove } = fixture(db);
    for (let index = 0; index < 12; index++) {
      const username = `race_${index}`;
      await enable('first', username);
      await Promise.all(index % 2 ? [enable('second', username), remove('first', username)]
        : [remove('first', username), enable('second', username)]);
      const active = await collection(db, 'profile_subscriptions').countDocuments({ username, enabled: true });
      const canonical = await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` });
      assert.equal(active, 1); assert.equal(canonical?.enabled, active > 0);
    }
  });

  await context.test('stale actors cannot undo a takeover or clear the new owner repair marker', async subtest => {
    for (const stage of ['global', 'monitor', 'link'] as const) await subtest.test(stage, async () => {
      const username = `stale_${stage}`, paused = deferred(), resume = deferred();
      const base = fixture(db);
      await base.enable('first', username);
      await collection(db, 'monitors').updateOne({ _id: `profile:${username}` },
        { $set: { enabled: true, nextRunAt: '2099-01-01' } }, { upsert: true });
      if (stage === 'monitor') await collection(db, 'monitors').deleteOne({ _id: `profile:${username}` });
      await collection(db, 'jobs').insertOne({ _id: `job:${username}`, account: username, state: 'queued' });
      let interceptedOnce = false;
      const actor = fixture(intercepted(db, (name, method, args, run) => {
        const update = args[1] as { $set?: { enabled?: boolean; deleted_at?: string } } | undefined;
        const matches = stage === 'global' ? name === 'registered_profiles' && method === 'updateOne' && update?.$set?.enabled === false
          : stage === 'monitor' ? name === 'monitors' && method === 'updateOne' && update?.$set?.enabled === false
            : name === 'profile_subscriptions' && method === 'updateOne' && typeof update?.$set?.deleted_at === 'string';
        if (matches && !interceptedOnce) { interceptedOnce = true; paused.resolve(); return resume.promise.then(run); }
        return run();
      }));
      const oldResult = actor.remove('first', username).then(value => ({ value, error: undefined }), error => ({ value: undefined, error }));
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`Actor did not pause at ${stage} write`)), 3000);
          void paused.promise.then(() => { clearTimeout(timer); resolve(); });
        });
        const repairs = collection(db, 'profile_subscription_repairs');
        const oldMarkers = (await repairs.find({ username }).toArray()).map(row => row._id);
        assert.equal(oldMarkers.length, 1);
        const lease = await collection(db, 'profile_lifecycle_locks').findOne({ _id: username });
        assert.ok(lease);
        await collection(db, 'profile_lifecycle_locks').updateOne({ _id: username, token: lease.token }, { $set: { expiresAt: new Date(0) } });
        const takeover = fixture(intercepted(db, (name, method, _args, run) => {
          if (name === 'profile_subscription_repairs' && method === 'deleteOne') throw new Error('Injected takeover repair clear failure');
          return run();
        }));
        await assert.rejects(takeover.enable(stage === 'link' ? 'first' : 'second', username), /Injected takeover repair clear failure/);
        const foreign = await repairs.find({ username, _id: { $nin: oldMarkers } }).toArray();
        assert.equal(foreign.length, 1);
        resume.resolve();
        const result = await oldResult;
        assert.ok(result.error instanceof ServiceUnavailableException);
        assert.equal((await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` }))?.enabled, true);
        assert.equal((await collection(db, 'monitors').findOne({ _id: `profile:${username}` }))?.enabled, true);
        assert.equal((await collection(db, 'jobs').findOne({ _id: `job:${username}` }))?.state, 'queued');
        assert.deepEqual(await repairs.findOne({ _id: foreign[0]._id }), foreign[0]);
        assert.equal(await collection(db, 'profile_subscriptions').countDocuments({ username, enabled: true }), 1);
        await (base.subscriptions as unknown as { repair: () => Promise<void> }).repair();
        assert.equal(await repairs.countDocuments({ username }), 0);
        assert.equal((await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` }))?.enabled, true);
      } finally { resume.resolve(); await oldResult; }
    });
  });

  await context.test('failure after subscription write leaves durable repair work that repairs canonical state', async () => {
    const username = 'repair_failure';
    let failed = false;
    const hookedDb = intercepted(db, (name, method, args, run) => {
      const update = args[1] as { $set?: { enabled?: boolean } };
      if (!failed && name === 'registered_profiles' && method === 'updateOne' && update.$set?.enabled === true) {
        failed = true; throw new Error('Injected failure before canonical write');
      }
      return run();
    });
    const { subscriptions, enable, events } = fixture(hookedDb);
    const internals = subscriptions as unknown as { repair: () => Promise<void> };
    await assert.rejects(enable('first', username), /Injected failure/);
    assert.equal(await collection(db, 'profile_subscriptions').countDocuments({ username, enabled: true }), 1);
    assert.equal((await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` }))?.enabled, false);
    const repairFilter = { $or: [{ _id: username }, { username }] };
    assert.equal(await collection(db, 'profile_subscription_repairs').countDocuments(repairFilter), 1);
    await internals.repair();
    assert.equal((await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` }))?.enabled, true);
    assert.equal(await collection(db, 'profile_subscription_repairs').countDocuments(repairFilter), 0);
    assert.equal(events.length, 1); await internals.repair(); assert.equal(events.length, 1);
  });

  await context.test('migration is idempotent, never claims ownerless data and does not resurrect deleted subscriptions', async () => {
    const registrations = collection(db, 'registered_profiles'), links = collection(db, 'profile_subscriptions');
    await registrations.insertMany([
      { _id: 'instagram:legacy_owned', username: 'legacy_owned', owner_id: 'old-owner', workspace_id: 'old-workspace', enabled: true, created_at: '2020-01-01' },
      { _id: 'instagram:legacy_paused', username: 'legacy_paused', owner_id: 'paused-owner', enabled: false },
      { _id: 'instagram:ownerless', username: 'ownerless', enabled: true },
      { _id: 'instagram:already_deleted', username: 'already_deleted', owner_id: 'old-owner', enabled: false, subscription_managed: true },
    ]);
    await migrateProfileSubscriptions(db);
    const migrated = await links.findOne({ _id: 'old-workspace:instagram:legacy_owned' });
    assert.equal(migrated?.enabled, true); assert.equal(migrated?.created_at, '2020-01-01');
    assert.equal((await links.findOne({ _id: 'paused-owner:instagram:legacy_paused' }))?.enabled, false);
    assert.equal(await links.countDocuments({ username: { $in: ['ownerless', 'already_deleted'] } }), 0);
    const before = await links.find().sort({ _id: 1 }).toArray();
    await migrateProfileSubscriptions(db); assert.deepEqual(await links.find().sort({ _id: 1 }).toArray(), before);
    await links.updateOne({ _id: 'old-workspace:instagram:legacy_owned' },
      { $set: { enabled: false, deleted_at: '2026-01-01T00:00:00.000Z', lifecycle_revision: 999 } });
    await migrateProfileSubscriptions(db);
    assert.equal(await links.countDocuments({ username: 'legacy_owned', deleted_at: { $exists: false } }), 0);
    assert.equal((await links.findOne({ _id: 'old-workspace:instagram:legacy_owned' }))?.deleted_at, '2026-01-01T00:00:00.000Z');
    assert.equal((await registrations.findOne({ _id: 'instagram:ownerless' }))?.subscription_managed, undefined);
  });

  await context.test('a paused stale migration cannot resurrect a subscription deleted after another replica migrates', async () => {
    const username = 'migration_takeover', paused = deferred(), resume = deferred();
    await collection(db, 'registered_profiles').insertOne({ _id: `instagram:${username}`, username,
      owner_id: 'migration-owner', workspace_id: 'migration-workspace', enabled: true });
    let interceptedOnce = false;
    const staleDb = intercepted(db, (name, method, args, run) => {
      const filter = args[0] as { _id?: string };
      if (!interceptedOnce && name === 'profile_subscriptions' && method === 'updateOne'
        && filter._id === `migration-workspace:instagram:${username}`) {
        interceptedOnce = true; paused.resolve(); return resume.promise.then(run);
      }
      return run();
    });
    const stale = migrateProfileSubscriptions(staleDb).then(() => undefined, error => error);
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Migration did not pause before subscription insert')), 3000);
        void paused.promise.then(() => { clearTimeout(timer); resolve(); });
      });
      await collection(db, 'profile_lifecycle_locks').updateOne({ _id: username }, { $set: { expiresAt: new Date(0) } });
      await migrateProfileSubscriptions(db);
      await fixture(db).remove('migration-workspace', username);
      const filter = { _id: `migration-workspace:instagram:${username}` };
      const tombstone = await collection(db, 'profile_subscriptions').findOne(filter);
      assert.ok(tombstone?.deleted_at); assert.equal(tombstone?.enabled, false);
      resume.resolve();
      const error = await stale;
      assert.ok(error === undefined || error instanceof ServiceUnavailableException);
      assert.deepEqual(await collection(db, 'profile_subscriptions').findOne(filter), tombstone);
      assert.equal(await collection(db, 'profile_subscriptions').countDocuments({ username, deleted_at: { $exists: false } }), 0);
      assert.equal((await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` }))?.enabled, false);
    } finally { resume.resolve(); await stale; }
  });

  await context.test('workspace deletion fences an enable already waiting for the profile lease', async () => {
    const workspace = randomUUID(), username = 'workspace_waiter', held = deferred(), resume = deferred();
    const base = fixture(db);
    const blocker = withProfileLifecycleLock(db, username, async () => { held.resolve(); await resume.promise; });
    await held.promise;
    const pending = base.enable(workspace, username).then(() => undefined, error => error);
    try {
      await cleanupWithFeed(db, base.subscriptions, [{ id: workspace, deletedAt: new Date().toISOString() }]);
      assert.ok(await workspaceDeletionFences(db).findOne({ _id: workspace }));
      assert.equal((await collection(db, 'settings').findOne({ _id: 'workspace-subscription-cleanup' }))?.afterId, workspace);
      resume.resolve(); await blocker;
      assert.ok(await pending instanceof NotFoundException);
      assert.equal(await collection(db, 'profile_subscriptions').countDocuments({ workspace_id: workspace, enabled: true }), 0);
      await (base.subscriptions as unknown as { repair: () => Promise<void> }).repair();
      assert.equal((await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` }))?.enabled, false);
    } finally { resume.resolve(); await blocker; await pending; }
  });

  await context.test('late link writes after cleanup cursor advances are rejected or recovered after interrupted creation', async subtest => {
    for (const stage of ['postcheck', 'interrupted'] as const) await subtest.test(stage, async () => {
      const workspace = randomUUID(), username = `workspace_${stage}`, paused = deferred(), resume = deferred();
      let interceptedOnce = false;
      const actor = fixture(intercepted(db, (name, method, args, run) => {
        const update = args[1] as { $set?: { enabled?: boolean } } | undefined;
        if (!interceptedOnce && name === 'profile_subscriptions' && method === 'updateOne' && update?.$set?.enabled === true) {
          interceptedOnce = true; paused.resolve();
          return resume.promise.then(async () => {
            const result = await run();
            if (stage === 'interrupted') throw new Error('Interrupted immediately after late link creation');
            return result;
          });
        }
        return run();
      }));
      const pending = actor.enable(workspace, username).then(() => undefined, error => error);
      const base = fixture(db);
      try {
        await waitForPause(paused.promise);
        await cleanupWithFeed(db, base.subscriptions, [{ id: workspace, deletedAt: new Date().toISOString() }]);
        assert.equal((await collection(db, 'settings').findOne({ _id: 'workspace-subscription-cleanup' }))?.afterId, workspace);
        resume.resolve();
        const error = await pending;
        if (stage === 'postcheck') assert.ok(error instanceof NotFoundException);
        else assert.match(String(error), /Interrupted immediately/);
        assert.equal(await collection(db, 'profile_subscription_repairs').countDocuments({ username }), 1);
        await (base.subscriptions as unknown as { repair: () => Promise<void> }).repair();
        const link = await collection(db, 'profile_subscriptions').findOne({ workspace_id: workspace, username });
        assert.equal(link?.enabled, false); assert.ok(link?.deleted_at);
        assert.equal((await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` }))?.enabled, false);
        assert.equal((await collection(db, 'monitors').findOne({ _id: `profile:${username}` }))?.enabled, false);
        assert.equal(await collection(db, 'profile_subscription_repairs').countDocuments({ username }), 0);
      } finally { resume.resolve(); await pending; }
    });
  });

  await context.test('sole workspace can correct scraping handle without changing profile identity or collected history', async () => {
    const username = 'correctable', value = fixture(db);
    await value.enable('correct-first', username);
    const capture = { _id: 'correction-history', username, followers: 200 };
    await collection(db, 'metrics').insertOne(capture);
    const registration = await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` });
    const result = await value.controller.correctUsername(request('correct-first'), username, { username: ' @Correct.Handle ' }, process.env.API_KEY);
    assert.deepEqual(result, { username, instagram_username: 'correct.handle' });
    const global = await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` });
    const local = await collection(db, 'profile_subscriptions').findOne({ _id: `correct-first:instagram:${username}` });
    assert.equal(global?.username, username); assert.equal(global?._id, registration?._id);
    assert.equal(global?.instagram_username, 'correct.handle'); assert.equal(local?.instagram_username, 'correct.handle');
    assert.equal(global?.initial_message_id, registration?.initial_message_id);
    assert.equal(global?.created_at, registration?.created_at);
    assert.deepEqual(await collection(db, 'metrics').findOne({ _id: capture._id }), capture);
    assert.equal(value.events.length, 1);
  });

  await context.test('deleted workspace cleanup preserves monitoring and history still required by another workspace', async () => {
    const workspace = randomUUID(), username = 'workspace_shared', value = fixture(db);
    await value.enable(workspace, username); await value.enable('surviving-workspace', username);
    const capture = { _id: 'workspace-shared-history', username, followers: 99 };
    await collection(db, 'metrics').insertOne(capture);
    await cleanupWithFeed(db, value.subscriptions, [{ id: workspace, deletedAt: new Date().toISOString() }]);
    const deleted = await collection(db, 'profile_subscriptions').findOne({ workspace_id: workspace, username });
    assert.ok(deleted?.deleted_at); assert.equal(deleted?.enabled, false);
    assert.equal((await collection(db, 'profile_subscriptions').findOne({ workspace_id: 'surviving-workspace', username }))?.enabled, true);
    assert.equal((await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` }))?.enabled, true);
    assert.equal((await collection(db, 'monitors').findOne({ _id: `profile:${username}` }))?.enabled, true);
    assert.deepEqual(await collection(db, 'metrics').findOne({ _id: capture._id }), capture);
    assert.equal(value.events.filter(event => event.type === 'profile_removed').length, 0);
  });

  await context.test('another workspace subscription, including paused access, prevents unilateral shared handle correction', async () => {
    const value = fixture(db);
    for (const state of ['enabled', 'paused']) {
      const username = `correction_${state}`;
      await value.enable('correct-first', username); await value.enable('correct-second', username);
      if (state === 'paused') await value.pause('correct-second', username);
      await assert.rejects(value.controller.correctUsername(request('correct-first'), username,
        { username: 'unilateral.change' }, process.env.API_KEY), error => error instanceof ConflictException && error.getStatus() === 409);
      assert.equal((await collection(db, 'registered_profiles').findOne({ _id: `instagram:${username}` }))?.instagram_username, undefined);
      assert.equal((await collection(db, 'profile_subscriptions').findOne({ _id: `correct-first:instagram:${username}` }))?.instagram_username, undefined);
    }
  });
});
