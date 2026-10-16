import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { IdentityGuard, type IdentityRequest } from '../src/identity.guard';
import type { ReadDatabaseService } from '../src/read-database.service';
import { officialDetailResponse } from '../src/official-profile-details';

const userId = randomUUID();
test('official profile views and images respect profile scopes without connection administration', async () => {
  const priorFetch = globalThis.fetch, priorKey = process.env.API_KEY;
  const guard = new IdentityGuard({} as ReadDatabaseService);
  process.env.API_KEY = 'test-key';
  let permissions = ['profiles:view'];
  globalThis.fetch = async () => Response.json({ user: { id: userId, name: 'Viewer', email: 'viewer@example.test' },
    workspace: { id: userId, grants: [{ profiles: ['mine'], permissions }] } });
  const context = (path: string, username = '') => ({ switchToHttp: () => ({ getRequest: () => ({
    route: { path }, method: 'GET', params: {}, query: { username },
    headers: { 'x-api-key': 'test-key', authorization: `Bearer ${'a'.repeat(43)}` },
  } as Partial<IdentityRequest>) }) }) as unknown as ExecutionContext;
  try {
    assert.equal(await guard.canActivate(context('/instagram-official/connected-profiles')), true);
    assert.equal(await guard.canActivate(context('/monitoring/live')), true);
    assert.equal(await guard.canActivate(context('/monitoring/authorization')), true);
    for (const route of ['/instagram-official/profile', '/instagram-official/avatar', '/instagram-official/media', '/instagram-official/insights', '/instagram-official/demographics', '/instagram-official/stories', '/instagram-official/story-media']) {
      assert.equal(await guard.canActivate(context(route, 'mine')), true);
      await assert.rejects(guard.canActivate(context(route, 'foreign')), { status: 403 });
    }
    await assert.rejects(guard.canActivate(context('/connections/instagram')), { status: 403 });
    permissions = ['connections:read'];
    await assert.rejects(guard.canActivate(context('/monitoring/live')), { status: 403 });
    await assert.rejects(guard.canActivate(context('/monitoring/authorization')), { status: 403 });
    await assert.rejects(guard.canActivate(context('/instagram-official/connected-profiles')), { status: 403 });
    permissions = ['profiles:create'];
    await assert.rejects(guard.canActivate(context('/instagram-official/profile', 'mine')), { status: 403 });
  } finally { globalThis.fetch = priorFetch; if (priorKey === undefined) delete process.env.API_KEY; else process.env.API_KEY = priorKey; }
});

test('Meta detail response proxies photos, preserves unknown metrics and never substitutes collector data', () => {
  const result = officialDetailResponse({ id: '44', username: 'mine', fetchedAt: '2026-10-15', followers_count: 0,
    profile_picture_url: 'https://cdn.example/avatar.jpg', media: { data: [{ id: '123', media_url: 'https://cdn.example/image.jpg' }] } });
  assert.equal(result.followers, 0); assert.equal(result.following, null);
  assert.equal(result.publications[0].likes, null); assert.equal(result.publications[0].comments, null);
  assert.match(result.imageUrl!, /^\/api\/assets\/instagram-official\/avatar\?/);
  assert.match(result.imageUrl!, /connected=1/);
  assert.match(result.publications[0].imageUrl!, /^\/api\/assets\/instagram-official\/media\?/);
  assert.ok(!JSON.stringify(result).includes('cdn.example'));
});
