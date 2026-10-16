import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listConnectedProfiles } from '../src/connected-profiles';
import { authorize } from '../src/access';
import type { Connection, ConnectionStore, Identity } from '../src/types';

const identity: Identity = { userId: 'user', workspaceId: 'workspace', permissions: ['profiles:view'], profileScope: null };
const connection = (username: string, status: Connection['status'] = 'connected'): Connection => ({ _id: username,
  workspaceId: 'workspace', instagramId: '44', username, name: username, pageId: '', pageName: '', connectedBy: 'user',
  connectedAt: '2026-10-15', updatedAt: '2026-10-15', status, encryptedToken: 'must-never-leak', revision: 1 });
const store = (connections: Connection[], requested: string[] = []): ConnectionStore => ({
  list: async workspaceId => { requested.push(workspaceId); return connections; }, find: async () => null,
  createState: async () => {}, consumeState: async () => null, save: async () => {}, disconnect: async () => false,
});
const preview = async (username: string) => ({ username, name: 'Official name', biography: '', followers: 123,
  posts: 8, imageUrl: null, fetchedAt: '2026-10-15', provider: 'meta' as const });

test('lists only active connections in requested workspace, without collector registrations', async () => {
  const requested: string[] = [];
  const rows = await listConnectedProfiles(store([connection('connected'), connection('revoked', 'disconnected')], requested), identity, preview);
  assert.deepEqual(requested, ['workspace']); assert.deepEqual(rows.map(row => row.username), ['connected']);
  assert.equal(rows[0].followers, 123); assert.equal(rows[0].posts, 8);
  assert.ok(!JSON.stringify(rows).includes('must-never-leak'));
  assert.ok(!('workspaceId' in rows[0])); assert.ok(!('connectedBy' in rows[0]));
});

test('restricted viewers never fetch or receive other profiles', async () => {
  const fetched: string[] = [];
  const rows = await listConnectedProfiles(store([connection('visible'), connection('hidden')]), { ...identity, profileScope: ['visible'] },
    async username => { fetched.push(username); return preview(username); });
  assert.deepEqual(fetched, ['visible']); assert.deepEqual(rows.map(row => row.username), ['visible']);
});

test('scope must be explicitly resolved and profiles:view is required', async () => {
  await assert.rejects(listConnectedProfiles(store([]), { ...identity, profileScope: undefined }, preview), /permissão/);
  await assert.rejects(listConnectedProfiles(store([]), { ...identity, permissions: ['connections:read'] }, preview), /permissão/);
});

test('provider failure preserves connected account but does not invent metrics or expose errors', async () => {
  const rows = await listConnectedProfiles(store([connection('clinic')]), identity, async () => { throw new Error('private-token'); });
  assert.equal(rows[0].available, false); assert.equal(rows[0].followers, null); assert.equal(rows[0].posts, null);
  assert.ok(!JSON.stringify(rows).includes('private-token')); assert.equal(rows[0].username, 'clinic');
});

test('empty connections return empty table even when collector has profiles elsewhere', async () => {
  assert.deepEqual(await listConnectedProfiles(store([]), identity, preview), []);
});

test('IAM authorization resolves profile scope independently of connection administration', async () => {
  const previous = process.env.OFFICIAL_SERVICE_KEY; process.env.OFFICIAL_SERVICE_KEY = 'test-key';
  try {
    const request: typeof fetch = async () => Response.json({ user: { id: 'user' }, workspace: { id: 'workspace', grants: [
      { profiles: ['visible'], permissions: ['profiles:view'] }, { profiles: ['hidden'], permissions: ['profiles:create'] },
    ] } });
    const result = await authorize({ authorization: `Bearer ${'a'.repeat(43)}`, 'x-internal-key': 'test-key' }, 'profile-list', request);
    assert.deepEqual(result.profileScope, ['visible']); assert.deepEqual(result.permissions, ['profiles:view']);
  } finally { if (previous === undefined) delete process.env.OFFICIAL_SERVICE_KEY; else process.env.OFFICIAL_SERVICE_KEY = previous; }
});
