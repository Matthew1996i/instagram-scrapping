import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { IdentityGuard, type IdentityRequest } from '../src/identity.guard';
import { MonitoringReadService } from '../src/monitoring-read.service';
import { AppController } from '../src/app.controller';
import { BrandController } from '../src/brand.controller';
import { visibleProfileUsernames, type WorkspaceAccess } from '../src/workspace-access';

type Row = Record<string, any>;
const access = (profiles: string[] | null = null, id = 'owner'): WorkspaceAccess => ({ id, name: id, ownerId: 'owner',
  grants: [{ permissions: ['profiles:view'], profiles }] });
const identity = (workspace = access()): IdentityRequest['identity'] => ({ id: randomUUID(), name: 'Reader', email: 'reader@example.test', workspace });
const matches = (row: Row, filter: Row): boolean => Object.entries(filter).every(([key, value]) => {
  if (key === '$and') return value.every((item: Row) => matches(row, item));
  if (key === '$or') return value.some((item: Row) => matches(row, item));
  if (value && typeof value === 'object' && '$ne' in value) return row[key] !== value.$ne;
  if (value && typeof value === 'object' && '$exists' in value) return (row[key] !== undefined) === value.$exists;
  if (value && typeof value === 'object' && '$in' in value)
    return Array.isArray(row[key]) ? row[key].some((entry: unknown) => value.$in.includes(entry)) : value.$in.includes(row[key]);
  return row[key] === value;
});
const query = <T>(value: T) => {
  const result = { lean: async () => value, toArray: async () => value, sort: (_?: unknown) => result, limit: (_?: unknown) => result };
  return result;
};
const fixture = () => {
  const registration = (username: string, fields: Row = {}): Row => ({ _id: `instagram:${username}`, username,
    source: 'instagram', enabled: true, next_run_at: '2026-10-14T12:00:00Z', initial_mapping_state: 'complete', ...fields });
  const rows: Record<string, Row[]> = {
    registered_profiles: [registration('personal', { owner_id: 'owner' }), registration('explicit', { workspace_id: 'shared', owner_id: 'owner' }),
      registration('managed', { owner_id: 'owner', subscription_managed: true }), registration('foreign', { owner_id: 'elsewhere' }),
      registration('ownerless'), registration('duplicate', { owner_id: 'owner' }), registration('subscribed', { subscription_managed: true })],
    profile_subscriptions: ['duplicate', 'subscribed'].map(username => ({ _id: `owner:instagram:${username}`, username,
      workspace_id: 'owner', source: 'instagram', enabled: false, instagram_username: `local.${username}` })),
    brand_workspaces: [{ _id: 'brand:owner', name: 'Brand', usernames: ['personal', 'managed', 'subscribed', 'foreign'] }],
    brand_configurations: [], brand_configuration_selections: [],
    profiles: [], posts: [], accounts: [], jobs: [], monitors: [], profile_metric_history: [], profile_analysis: [],
  };
  for (const profile of rows.registered_profiles) {
    rows.profiles.push({ _id: profile.username, username: profile.username, imageUrl: `https://cdninstagram.com/${profile.username}.jpg`, counts: {} });
    rows.posts.push({ _id: `${profile.username}_post`, sourceKeys: [`profile:${profile.username}`] });
    rows.jobs.push({ _id: `${profile.username}-job`, account: profile.username });
    rows.monitors.push({ _id: `profile:${profile.username}`, kind: 'profile', username: profile.username });
  }
  const native = (name: string) => ({
    find: (filter: Row = {}) => query(rows[name].filter(row => matches(row, filter))),
    findOne: async (filter: Row) => rows[name].find(row => matches(row, filter)) ?? null,
  });
  const model = (name: string) => ({ ...native(name), findOne: (filter: Row) => query(rows[name].find(row => matches(row, filter)) ?? null) });
  return { collection: native, models: { registrations: model('registered_profiles'), subscriptions: model('profile_subscriptions'),
    profiles: model('profiles'), posts: model('posts'), metrics: model('profile_metric_history'), analyses: model('profile_analysis') } };
};

test('read-only compatibility retains only unmanaged owned legacy profiles and gives local links precedence', async () => {
  const previous = process.env.API_READ_ONLY;
  process.env.API_READ_ONLY = 'true';
  try {
    const database = fixture(), service = new MonitoringReadService(database as never);
    assert.deepEqual((await visibleProfileUsernames(database as never, access())).sort(), ['duplicate', 'personal', 'subscribed']);
    assert.deepEqual(await visibleProfileUsernames(database as never, access(null, 'shared')), ['explicit']);
    assert.deepEqual(await visibleProfileUsernames(database as never, access(['personal'])), ['personal']);
    const list = await service.registeredProfiles(access());
    assert.deepEqual(list.map(profile => profile.username).sort(), ['duplicate', 'personal', 'subscribed']);
    assert.equal(list.filter(profile => profile.username === 'duplicate').length, 1);
    assert.equal(list.find(profile => profile.username === 'duplicate')?.enabled, false);
    assert.equal(list.find(profile => profile.username === 'duplicate')?.instagram_username, 'local.duplicate');
    const detail = await service.registeredProfile('personal', true, undefined, false, access());
    assert.equal(detail.registration.username, 'personal');
    assert.equal(Object.hasOwn(detail.registration, 'owner_id'), false);
    for (const username of ['managed', 'foreign', 'ownerless', 'explicit'])
      await assert.rejects(service.registeredProfile(username, true, undefined, false, access()), { status: 404 });
    process.env.API_READ_ONLY = 'false';
    assert.deepEqual(await visibleProfileUsernames(database as never, access()), ['duplicate', 'subscribed']);
    await assert.rejects(new IdentityGuard(database as never).requireProfile(identity(), 'personal'), { status: 404 });
  } finally { if (previous === undefined) delete process.env.API_READ_ONLY; else process.env.API_READ_ONLY = previous; }
});

test('legacy read-only authorization is consistent for profiles, posts, images, jobs, collections, monitors and brand', async () => {
  const previous = process.env.API_READ_ONLY, oldKey = process.env.API_KEY, oldFetch = globalThis.fetch;
  process.env.API_READ_ONLY = 'true'; process.env.API_KEY = 'readonly-test';
  const database = fixture(), reader = database as never, user = identity();
  const guard = new IdentityGuard(reader), monitoring = new MonitoringReadService(reader);
  const controller = new AppController(reader, monitoring, {} as never);
  const request = { identity: user } as IdentityRequest;
  try {
    await guard.requireProfile(user, 'personal'); await guard.requirePost(user, 'personal_post');
    await assert.rejects(guard.requireProfile(user, 'managed'), { status: 404 });
    await assert.rejects(guard.requirePost(user, 'managed_post'), { status: 404 });
    await assert.rejects(guard.requireProfile(user, 'personal', 'analysis:run'), { status: 404 });
    await assert.rejects(guard.requireProfile(identity(access(['subscribed'])), 'personal'), { status: 404 });
    globalThis.fetch = async () => new Response(JSON.stringify({ user, workspace: user.workspace }));
    const imageContext = (username: string) => ({ switchToHttp: () => ({ getRequest: () => ({
      route: { path: '/images' }, params: {}, method: 'GET', query: { src: `https://cdninstagram.com/${username}.jpg` },
      headers: { 'x-api-key': 'readonly-test', authorization: `Bearer ${'a'.repeat(43)}` },
    }) }) });
    assert.equal(await guard.canActivate(imageContext('personal') as never), true);
    await assert.rejects(guard.canActivate(imageContext('managed') as never), { status: 404 });
    assert.deepEqual((await controller.jobs(request, 'readonly-test')).map(job => job.account).sort(), ['duplicate', 'personal', 'subscribed']);
    assert.deepEqual((await controller.snapshots(request, 'readonly-test')).map(profile => profile.username).sort(), ['duplicate', 'personal', 'subscribed']);
    assert.deepEqual((await monitoring.accounts(user.workspace)).map(profile => profile.username).sort(), ['duplicate', 'personal', 'subscribed']);
    const brand = new BrandController({ database } as never, reader, monitoring, guard);
    assert.deepEqual((await brand.configuration(request, 'readonly-test')).brand?.usernames, ['personal', 'subscribed']);
  } finally {
    globalThis.fetch = oldFetch;
    if (previous === undefined) delete process.env.API_READ_ONLY; else process.env.API_READ_ONLY = previous;
    if (oldKey === undefined) delete process.env.API_KEY; else process.env.API_KEY = oldKey;
  }
});
