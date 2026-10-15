import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { IdentityGuard, type IdentityRequest } from '../src/identity.guard';
import type { ReadDatabaseService } from '../src/read-database.service';
import { RateLimitGuard } from '../src/rate-limit.guard';
import { resolveRegisteredProfileUsername } from '../src/profile-identity';
import type { RegistrationDatabaseService } from '../src/registration-database.service';

const userId = randomUUID(), foreignId = randomUUID();
const rows: Record<string, Record<string, unknown>[]> = {
  registered_profiles: [{ _id: 'instagram:mine', username: 'mine', owner_id: userId }, { _id: 'instagram:other', username: 'other', owner_id: foreignId }, { _id: 'instagram:legacy', username: 'legacy' }],
  profile_subscriptions: [{ _id: `${userId}:instagram:mine`, username: 'mine', workspace_id: userId },
    { _id: `${foreignId}:instagram:other`, username: 'other', workspace_id: foreignId },
    ...[userId, foreignId].map(workspace_id => ({ _id: `${workspace_id}:instagram:shared`, username: 'shared', workspace_id }))],
  posts: [{ _id: 'own_post', sourceKeys: ['profile:mine'] }, { _id: 'other_post', sourceKeys: ['profile:other'] },
    { _id: 'shared_post', sourceKeys: ['profile:shared'] }],
  monitors: [{ id: 'mine-monitor', kind: 'profile', username: 'mine' }, { id: 'other-monitor', kind: 'profile', username: 'other' }],
  jobs: [{ _id: 'own-job', account: 'mine' }, { _id: 'foreign-job', account: 'other' }],
};
function matches(row: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object' && '$ne' in value) return row[key] !== (value as { $ne: unknown }).$ne;
    if (key === '$and') return (value as Record<string, unknown>[]).every(item => matches(row, item));
    if (value && typeof value === 'object' && '$exists' in value) return (row[key] !== undefined) === (value as { $exists: boolean }).$exists;
    if (key === '$or') return (value as Record<string, unknown>[]).some(item => matches(row, item));
    if (value && typeof value === 'object' && '$in' in value) {
      const options = (value as { $in: unknown[] }).$in;
      return Array.isArray(row[key]) ? (row[key] as unknown[]).some(item => options.includes(item)) : options.includes(row[key]);
    }
    return row[key] === value;
  });
}
const database = { collection: (name: string) => ({
  findOne: async (filter: Record<string, unknown>) => rows[name]?.find(row => matches(row, filter)) || null,
  find: (filter: Record<string, unknown>) => ({ toArray: async () => rows[name]?.filter(row => matches(row, filter)) || [] }),
}) } as unknown as ReadDatabaseService;
const context = (request: Partial<IdentityRequest>) => ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;
test('profile sharing does not grant brand consultation or operational feeds', async () => {
  const guard = new IdentityGuard(database), oldFetch = globalThis.fetch, oldKey = process.env.API_KEY;
  process.env.API_KEY = 'test-service-key';
  let permissions = ['profiles:view'];
  globalThis.fetch = async () => new Response(JSON.stringify({ user: { id: userId, name: 'Viewer', email: 'viewer@example.test' },
    workspace: { id: userId, ownerId: foreignId, name: 'Shared', grants: [{ permissions, profiles: null }] } }));
  const request = (path: string, method = 'GET') => ({ route: { path }, params: {}, query: {}, method,
    headers: { 'x-api-key': 'test-service-key', authorization: `Bearer ${'a'.repeat(43)}` } });
  try {
    for (const route of ['/brand', '/brand/audience', '/brand/publications/performance', '/jobs', '/collections', '/monitors/accounts', '/settings/jev'])
      await assert.rejects(guard.canActivate(context(request(route))), { status: 403 });
    permissions = ['profiles:view', 'brand:view'];
    assert.equal(await guard.canActivate(context(request('/brand/audience'))), true);
    await assert.rejects(guard.canActivate(context(request('/brand', 'PUT'))), { status: 403 });
    permissions = ['profiles:view', 'brand:manage'];
    assert.equal(await guard.canActivate(context(request('/brand'))), true);
    assert.equal(await guard.canActivate(context(request('/brand', 'PUT'))), true);
    await assert.rejects(guard.canActivate(context(request('/brand/configurations/:id', 'DELETE'))), { status: 403 });
    const actions = [
      ['brand:create', '/brand/configurations', 'POST'], ['brand:update', '/brand', 'PUT'],
      ['brand:select', '/brand/configurations/:id/activate', 'POST'], ['brand:delete', '/brand/configurations/:id', 'DELETE'],
    ];
    for (const [permission, route, method] of actions) {
      permissions = ['profiles:view', permission];
      assert.equal(await guard.canActivate(context(request(route, method))), true);
      for (const [otherPermission, otherRoute, otherMethod] of actions) if (otherPermission !== permission)
        await assert.rejects(guard.canActivate(context(request(otherRoute, otherMethod))), { status: 403 });
    }
  } finally { globalThis.fetch = oldFetch; process.env.API_KEY = oldKey; }
});
test('identity guard rejects missing sessions, foreign and legacy profiles, posts, jobs and monitor comparisons', async () => {
  const guard = new IdentityGuard(database), oldFetch = globalThis.fetch, oldKey = process.env.API_KEY;
  process.env.API_KEY = 'test-service-key';
  globalThis.fetch = async () => new Response(JSON.stringify({ user: { id: userId, name: 'Test', email: 'test@example.test' }, workspace: { id: userId, ownerId: userId, name: 'Test', grants: [{ permissions: ['profiles:view', 'profiles:create', 'profiles:update', 'profiles:delete', 'analysis:run', 'brand:manage', 'configuration:access-profiles:read', 'configuration:access-profiles:write', 'configuration:access-profiles:update', 'configuration:access-profiles:delete'], profiles: null }] } }));
  const request = (path: string, params = {}, query = {}, method = 'GET', body = {}) => ({ route: { path }, params, query, method, body,
    headers: { 'x-api-key': 'test-service-key', authorization: `Bearer ${'a'.repeat(43)}` } });
  try {
    await assert.rejects(guard.canActivate(context({ ...request('/registered-profiles'), headers: { 'x-api-key': 'test-service-key' } })), { status: 401 });
    assert.equal(await guard.canActivate(context(request('/registered-profiles/:username', { username: 'mine' }))), true);
    for (const username of ['other', 'legacy']) await assert.rejects(guard.canActivate(context(request('/registered-profiles/:username', { username }))), { status: 404 });
    assert.equal(await guard.canActivate(context(request('/stored/posts/:shortcode', { shortcode: 'own_post' }))), true);
    await assert.rejects(guard.canActivate(context(request('/stored/posts/:shortcode', { shortcode: 'other_post' }))), { status: 404 });
    await assert.rejects(guard.canActivate(context(request('/images', {}, { post: 'other_post' }))), { status: 404 });
    await assert.rejects(guard.canActivate(context(request('/images', {}, { src: 'https://cdninstagram.com/foreign.jpg' }))), { status: 404 });
    assert.equal(await guard.canActivate(context(request('/registered-profiles', {}, {}, 'POST', { username: 'other', enabled: true, owner_id: userId }))), true);
    await assert.rejects(guard.canActivate(context(request('/registered-profiles', {}, {}, 'POST', { username: 'other', enabled: false }))), { status: 404 });
    assert.equal(await guard.canActivate(context(request('/registered-profiles/:username', { username: 'shared' }))), true);
    assert.equal(await guard.canActivate(context(request('/stored/posts/:shortcode', { shortcode: 'shared_post' }))), true);
    await assert.rejects(guard.canActivate(context(request('/monitors/accounts/:id/common/:otherId', { id: 'mine-monitor', otherId: 'other-monitor' }))), { status: 404 });
    await assert.rejects(guard.canActivate(context(request('/jobs/:id', { id: 'foreign-job' }))), { status: 404 });
    await assert.rejects(guard.canActivate(context(request('/feed'))), { status: 403 });
    await assert.rejects(guard.canActivate(context(request('/settings/jev', {}, {}, 'POST'))), { status: 403 });
    globalThis.fetch = async () => { throw new Error('offline'); };
    await assert.rejects(guard.canActivate(context(request('/registered-profiles'))), { status: 503 });
  } finally { globalThis.fetch = oldFetch; if (oldKey === undefined) delete process.env.API_KEY; else process.env.API_KEY = oldKey; }
});
test('API rate limiter shares counters between instances and returns 429 with retry information', async () => {
  let count = 0, retry = ''; const store = { database: { collection: () => ({ findOneAndUpdate: async () => ({ count: ++count }) }) } } as unknown as RegistrationDatabaseService;
  const first = new RateLimitGuard(store), second = new RateLimitGuard(store), previous = process.env.API_RATE_LIMIT;
  process.env.API_RATE_LIMIT = '2';
  const ctx = { switchToHttp: () => ({ getRequest: () => ({ socket: { remoteAddress: '127.0.0.1' }, route: { path: '/registered-profiles' } }),
    getResponse: () => ({ setHeader: (_name: string, value: string) => { retry = value; } }) }) } as unknown as ExecutionContext;
  try { await first.canActivate(ctx); await second.canActivate(ctx); await assert.rejects(first.canActivate(ctx), { status: 429 }); assert.equal(retry, '60'); }
  finally { if (previous === undefined) delete process.env.API_RATE_LIMIT; else process.env.API_RATE_LIMIT = previous; }
});

test('corrected handles resolve only explicit aliases and reject ambiguous mappings', async () => {
  const mappings = rows.registered_profiles;
  mappings.push({ _id: 'instagram:canonical.name', username: 'canonical.name', instagram_username: 'currentname' });
  try {
    assert.equal(await resolveRegisteredProfileUsername(database, 'currentname'), 'canonical.name');
    assert.equal(await resolveRegisteredProfileUsername(database, 'canonicalname'), 'canonicalname');
    assert.equal(await resolveRegisteredProfileUsername(database, 'canonical_name'), 'canonical_name');
    mappings.push({ _id: 'instagram:ambiguous', username: 'ambiguous', instagram_username: 'currentname' });
    await assert.rejects(resolveRegisteredProfileUsername(database, 'currentname'), { status: 409 });
  } finally { rows.registered_profiles = mappings.filter(row => !['canonical.name', 'ambiguous'].includes(String(row.username))); }
});
