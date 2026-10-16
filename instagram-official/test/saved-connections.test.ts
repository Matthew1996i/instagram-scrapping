import test from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from 'mongodb';
import { savedConnections } from '../src/saved-connections';
import type { Connection } from '../src/types';
const connection: Connection = { _id: 'id', workspaceId: 'workspace', instagramId: '44', username: 'mine', name: 'Old name', pageId: '', pageName: '', connectedBy: 'user', connectedAt: '', updatedAt: '', status: 'connected', revision: 1, encryptedToken: 'private', encryptedDiscoveryToken: 'private-discovery' };
test('saved selector metadata uses a workspace-scoped database read without calling Meta', async () => {
  let query: unknown;
  const database = { collection: (name: string) => { assert.equal(name, 'official_profile_cache'); return { find: (filter: unknown) => { query = filter; return { toArray: async () => [{ _id: 'workspace:mine:mine', fetchedAt: 'now', profile: { name: 'Saved name', profile_picture_url: 'https://cdn.example/photo.jpg' } }] }; } }; } } as unknown as Db;
  const [result] = await savedConnections(database, 'workspace', [connection]);
  assert.deepEqual(query, { _id: { $in: ['workspace:mine:mine'] } });
  assert.equal(result.name, 'Saved name'); assert.match(result.imageUrl!, /connected=1/);
  assert.equal('encryptedToken' in result, false); assert.equal('encryptedDiscoveryToken' in result, false);
  assert.ok(!JSON.stringify(result).includes('cdn.example'));
});
test('connections remain selectable before their first saved photo is available', async () => {
  const database = { collection: () => ({ find: () => ({ toArray: async () => [] }) }) } as unknown as Db;
  const [result] = await savedConnections(database, 'workspace', [connection]);
  assert.equal(result.username, 'mine'); assert.equal(result.name, 'Old name'); assert.equal(result.imageUrl, null);
});
