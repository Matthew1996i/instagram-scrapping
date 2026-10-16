import test from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from 'mongodb';
import { MetricsService } from '../src/metrics-service';
import { ProfileDiscovery } from '../src/profile-discovery';
import { MetaProvider } from '../src/meta-provider';
import { TokenVault } from '../src/token-vault';
import { mapInsights } from '../src/account-insights';
import { mapFollowerGrowth } from '../src/follower-growth';
import type { Connection, ConnectionStore, Identity } from '../src/types';

const identity: Identity = { userId: 'user', workspaceId: 'workspace', permissions: ['profiles:view'], profileScope: null };
const vault = new TokenVault(Buffer.alloc(32, 1).toString('base64'));
const connection: Connection = { _id: 'connection', instagramId: '44', username: 'clinic', workspaceId: 'workspace',
  name: 'Clinic', pageId: '', pageName: '', connectedBy: 'user', connectedAt: '', updatedAt: '', revision: 1,
  status: 'connected', encryptedToken: vault.encrypt('token', 'workspace', '44') };
const store: ConnectionStore = { list: async () => [connection], find: async () => connection,
  createState: async () => {}, consumeState: async () => null, save: async () => {}, disconnect: async () => false };
const settings = { appId: '123', appSecret: 'test', version: 'v24.0', redirectUri: 'https://localhost:3002/callback' };
const range = () => [new Date(Date.now() - 86400000).toISOString(), new Date().toISOString()] as const;

test('each completed insights request consults Meta again, without stored metric history', async () => {
  let calls = 0;
  const provider = new MetaProvider(settings);
  provider.insights = async () => mapInsights({ data: [{ name: 'views', total_value: { value: ++calls } }] }, {});
  const service = new MetricsService(store, provider, vault), [from, to] = range();
  const first = await service.read(identity, 'clinic', from, to), second = await service.read(identity, 'clinic', from, to);
  assert.equal(first.totals.views, 1); assert.equal(second.totals.views, 2); assert.equal(calls, 2);
  assert.ok(!('history' in second));
});

test('connected profile details never read saved metrics or silently fall back after Meta failure', async () => {
  let calls = 0, fail = false;
  let saved: unknown;
  const database = { collection: () => ({ updateOne: async (_filter: unknown, update: { $set: unknown }) => { saved = update.$set; }, findOne: async () => saved }) } as unknown as Db;
  const provider = new MetaProvider(settings);
  provider.discover = async () => { if (fail) throw Error('Meta unavailable');
    return { id: '44', username: 'clinic', followers_count: ++calls, media_count: 4 }; };
  const discovery = new ProfileDiscovery(database, database, store, provider, vault);
  assert.equal((await discovery.detail(identity, 'clinic')).followers_count, 1);
  assert.equal((await discovery.detail(identity, 'clinic')).followers_count, 2);
  assert.equal((await discovery.list(identity))[0].followers, 2); assert.equal(calls, 2);
  fail = true;
  await assert.rejects(discovery.detail(identity, 'clinic'), /Meta unavailable/);
  const failedList = await discovery.list(identity);
  assert.equal(failedList[0].followers, 2); assert.equal(failedList[0].available, true);
});

test('native follower gains and losses retain zero and never infer missing dimensions', () => {
  const result = mapFollowerGrowth({ data: [{ name: 'follows_and_unfollows', total_value: { breakdowns: [
    { dimension_keys: ['follow_type'], results: [{ dimension_values: ['FOLLOWER'], value: 0 }, { dimension_values: ['NON_FOLLOWER'], value: 2 }] },
  ] } }] });
  assert.deepEqual(result, { follows: 0, unfollows: 2, net: -2 });
  assert.deepEqual(mapFollowerGrowth({}), { follows: null, unfollows: null, net: null });
  assert.deepEqual(mapFollowerGrowth({ data: [{ name: 'follows_and_unfollows', total_value: { breakdowns: [
    { dimension_keys: ['follow_type'], results: [{ dimension_values: ['UNKNOWN'], value: 99 }] },
  ] } }] }), { follows: null, unfollows: null, net: null });
});

test('requests follower growth from Instagram separately and preserves totals if it is unavailable', async () => {
  const urls: URL[] = [];
  const provider = new MetaProvider(settings, async input => {
    const url = new URL(String(input)); urls.push(url);
    if (url.searchParams.get('metric') === 'follows_and_unfollows') return new Response(null, { status: 400 });
    return Response.json({ data: [{ name: 'views', total_value: { value: 10 } }] });
  });
  const result = await provider.insights('44', 'token', { since: String(Math.floor(Date.now() / 1000) - 86400), until: String(Math.floor(Date.now() / 1000)) });
  const growthRequest = urls.find(url => url.searchParams.get('metric') === 'follows_and_unfollows');
  assert.equal(growthRequest?.searchParams.get('breakdown'), 'follow_type');
  assert.equal(result.totals.views, 10); assert.equal(result.growth.follows, null);
});

test('publication images reuse authorized media metadata without requerying profile metrics', async () => {
  let calls = 0, active = true;
  const imageStore = { ...store, list: async () => active ? [connection] : [] };
  const database = { collection: () => ({ findOne: async () => ({ fetchedAt: '2026-10-15',
    profile: { id: '44', username: 'clinic', media: { data: [{ id: '99', media_url: 'https://example.com/image' }] } } }) }) } as unknown as Db;
  const provider = new MetaProvider(settings);
  provider.discover = async () => { calls++; throw Error('Images must not refresh metrics'); };
  const discovery = new ProfileDiscovery(database, database, imageStore, provider, vault);
  const media = await discovery.mediaDetail(identity, 'clinic');
  assert.equal(media.media?.data?.[0].id, '99'); assert.equal(calls, 0);
  active = false;
  await assert.rejects(discovery.mediaDetail(identity, 'clinic'), /não conectado/);
});
