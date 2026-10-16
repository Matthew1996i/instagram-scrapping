import test from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from 'mongodb';
import { ConnectionsService } from '../src/connections';
import { MongoConnectionStore } from '../src/mongo-store';
import { TokenVault } from '../src/token-vault';
import { publicConnection, type ConnectionStore, type Connection, type OAuthState, type Identity, type Provider } from '../src/types';
const identity: Identity = { userId: 'user', workspaceId: 'workspace', permissions: ['connections:update'] };
const connection: Connection = { _id: 'connection', workspaceId: 'workspace', instagramId: '44', username: 'mine', name: 'Mine', pageId: '', pageName: '', connectedBy: 'user', connectedAt: '', updatedAt: '', status: 'connected', encryptedToken: 'existing', revision: 1 };
const account = { instagramId: '44', username: 'mine', name: 'Mine', pageId: 'page', pageName: 'Page', token: 'discovery-token' };
const provider: Provider = { configured: true, authorizationUrl: state => `https://www.instagram.com/?state=${state}`, exchange: async () => [account] };
test('discovery OAuth remains bound to the initiating workspace and the existing account', async () => {
  let state: OAuthState | undefined, saved = false;
  const store: ConnectionStore = { list: async () => [connection], find: async workspace => workspace === identity.workspaceId ? connection : null,
    createState: async value => { state = value; }, consumeState: async () => state || null, disconnect: async () => false,
    save: async (owner, selected, value) => { assert.equal(owner.workspaceId, 'workspace'); assert.equal(selected[0].instagramId, '44'); assert.equal(value.provider, 'discovery'); saved = true; } };
  const discovery: Provider = { ...provider, authorizationUrl: state => `https://www.facebook.com/?state=${state}` };
  const service = new ConnectionsService(store, provider, Date.now, discovery);
  const authorization = new URL((await service.authorize(identity, 'connection', 'discovery')).authorizationUrl);
  assert.equal(authorization.hostname, 'www.facebook.com'); assert.equal(state?.workspaceId, 'workspace'); assert.equal(state?.revision, 1);
  assert.equal((await service.complete(identity, { state: authorization.searchParams.get('state'), code: 'code' })).monitoring, true);
  assert.equal(saved, true);
  await assert.rejects(service.authorize(identity, undefined, 'discovery'), /primeiro/);
});
test('supplemental Facebook authorization preserves the Instagram credential and encrypts per workspace', async () => {
  let update: { $set: Record<string, unknown> } | undefined;
  const database = { collection: () => ({ updateOne: async (_filter: unknown, value: typeof update) => { update = value; return { matchedCount: 1 }; } }) } as unknown as Db;
  const vault = new TokenVault(Buffer.alloc(32, 1).toString('base64'));
  await new MongoConnectionStore(database, vault).save(identity, [account], { _id: 'state', userId: 'user', workspaceId: 'workspace', expiresAt: new Date(), connectionId: 'connection', revision: 1, provider: 'discovery' });
  assert.equal(update?.$set.encryptedToken, undefined);
  assert.equal(vault.decrypt(String(update?.$set.encryptedDiscoveryToken), 'workspace', '44'), 'discovery-token');
  assert.throws(() => vault.decrypt(String(update?.$set.encryptedDiscoveryToken), 'foreign', '44'));
  const exposed = publicConnection({ ...connection, encryptedDiscoveryToken: 'private' });
  assert.equal(exposed.monitoringAuthorized, true); assert.equal('encryptedDiscoveryToken' in exposed, false); assert.equal('encryptedToken' in exposed, false);
});
test('monitoring readiness depends only on active authorization in the requested workspace', async () => {
  let owner = '';
  const store = { list: async (workspace: string) => { owner = workspace; return [{ ...connection, encryptedDiscoveryToken: 'private' }]; } } as unknown as ConnectionStore;
  const service = new ConnectionsService(store, provider);
  assert.deepEqual(await service.monitoringStatus(identity), { authorized: true }); assert.equal(owner, 'workspace');
  const disconnected = new ConnectionsService({ list: async () => [{ ...connection, status: 'disconnected', encryptedDiscoveryToken: 'private' }] } as unknown as ConnectionStore, provider);
  assert.deepEqual(await disconnected.monitoringStatus(identity), { authorized: false });
  const instagramOnly = new ConnectionsService({ list: async () => [connection] } as unknown as ConnectionStore, provider);
  assert.deepEqual(await instagramOnly.monitoringStatus(identity), { authorized: false });
});
test('disabling monitoring preserves the Instagram credential and scopes the write to the workspace', async () => {
  let write: Record<string, unknown> | undefined;
  const database = { collection: () => ({ updateOne: async (filter: unknown, update: Record<string, unknown>) => {
    assert.deepEqual(filter, { _id: 'connection', workspaceId: 'workspace', status: 'connected' }); write = update; return { matchedCount: 1 };
  }, deleteMany: async () => ({ deletedCount: 0 }) }) } as unknown as Db;
  const vault = new TokenVault(Buffer.alloc(32, 1).toString('base64'));
  const service = new ConnectionsService(new MongoConnectionStore(database, vault), provider);
  await assert.rejects(service.disconnectMonitoring(identity, 'connection'), /Sem permissão/);
  await service.disconnectMonitoring({ ...identity, permissions: ['connections:delete'] }, 'connection');
  const removed = write?.$unset as Record<string, string>;
  assert.equal(removed.encryptedDiscoveryToken, ''); assert.equal('encryptedToken' in removed, false);
  assert.equal('status' in (write?.$set as Record<string, unknown>), false);
});
