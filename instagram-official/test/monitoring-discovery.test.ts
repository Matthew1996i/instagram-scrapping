import test from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from 'mongodb';
import { ProfileDiscovery } from '../src/profile-discovery';
import { MetaProvider } from '../src/meta-provider';
import { FacebookProvider } from '../src/facebook-provider';
import { TokenVault } from '../src/token-vault';
import type { ConnectionStore, Connection, Identity } from '../src/types';
const identity: Identity = { userId: 'user', workspaceId: 'workspace', permissions: ['profiles:view'] };
const vault = new TokenVault(Buffer.alloc(32, 2).toString('base64'));
const connection: Connection = { _id: 'connection', workspaceId: 'workspace', instagramId: '44', username: 'mine', name: 'Mine', pageId: 'page', pageName: '', connectedBy: 'user', connectedAt: '', updatedAt: '', revision: 1, status: 'connected', encryptedDiscoveryToken: vault.encrypt('workspace-token', 'workspace', '44') };
const settings = { appId: '123', appSecret: 'secret', redirectUri: 'https://localhost:3002/callback', version: 'v24.0' };
test('each monitoring lookup fetches fresh Meta data and projects it into the capture database', async () => {
  let calls = 0; const projected: Array<Record<string, unknown>> = [];
  const database = { collection: (name: string) => ({ findOne: async () => name === 'registered_profiles' ? { instagram_username: 'observed' } : {}, updateOne: async (_filter: unknown, update: { $set?: Record<string, unknown> }) => { if (name === 'profiles') projected.push(update.$set!); } }) } as unknown as Db;
  const store = { list: async (workspace: string) => { assert.equal(workspace, 'workspace'); return [connection]; } } as unknown as ConnectionStore;
  const provider = new FacebookProvider(settings);
  provider.discover = async (username, token, caller) => { assert.equal(username, 'observed'); assert.equal(token, 'workspace-token'); assert.equal(caller, '44'); return { id: '55', username, followers_count: ++calls, media_count: 3 }; };
  const discovery = new ProfileDiscovery(database, database, store, new MetaProvider(settings), vault, Date.now, provider);
  assert.equal((await discovery.lookup(identity, 'observed', true)).followers, 1);
  assert.equal((await discovery.lookup(identity, 'observed', true)).followers, 2);
  assert.equal(projected.length, 2); assert.equal(projected[1]['counts.followers'], 2); assert.ok(projected[1].fetchedAt);
});
test('Instagram-only authorization cannot silently authorize third-party monitoring', async () => {
  const store = { list: async () => [{ ...connection, encryptedDiscoveryToken: undefined }] } as unknown as ConnectionStore;
  const database = { collection: () => ({ findOne: async () => null }) } as unknown as Db;
  const discovery = new ProfileDiscovery(database, database, store, new MetaProvider(settings), vault, Date.now, new FacebookProvider(settings));
  await assert.rejects(discovery.lookup(identity, 'observed'), /Em Monitoramento/);
});
