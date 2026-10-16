import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MetaProvider } from '../src/meta-provider';

const settings = { appId: '1234', appSecret: 'test-secret', redirectUri: 'http://localhost:3002/connections/instagram/callback', version: 'v24.0' };
const mockRequest = (results: unknown[], calls: { url: URL; options?: RequestInit }[] = []): typeof fetch =>
  async (input, options) => { calls.push({ url: new URL(String(input)), options }); return Response.json(results.shift()); };

test('opens Instagram directly and retains browser session and OAuth state', () => {
  const url = new URL(new MetaProvider(settings).authorizationUrl('state'));
  assert.equal(url.origin, 'https://www.instagram.com');
  assert.equal(url.pathname, '/oauth/authorize');
  assert.equal(url.searchParams.get('enable_fb_login'), '0');
  assert.equal(url.searchParams.get('scope'), 'instagram_business_basic,instagram_business_manage_insights,instagram_business_manage_comments');
  assert.equal(url.searchParams.get('state'), 'state');
  assert.equal(url.searchParams.get('force_authentication'), null);
});

test('uses Instagram code exchange then long-lived token and authorized identity', async () => {
  const calls: { url: URL; options?: RequestInit }[] = [];
  const provider = new MetaProvider(settings, mockRequest([{ access_token: 'short', user_id: 44 }, { access_token: 'long' },
    { user_id: '44', username: 'clinic', name: 'Clinic' }], calls));
  const accounts = await provider.exchange('single-use-code');
  assert.deepEqual(accounts, [{ instagramId: '44', username: 'clinic', name: 'Clinic', pageId: '', pageName: '', token: 'long' }]);
  assert.equal(calls[0].url.origin, 'https://api.instagram.com');
  assert.equal(calls[0].options?.method, 'POST');
  assert.equal(new URLSearchParams(String(calls[0].options?.body)).get('grant_type'), 'authorization_code');
  assert.equal(calls[1].url.searchParams.get('grant_type'), 'ig_exchange_token');
  assert.equal(calls[2].url.origin, 'https://graph.instagram.com');
  assert.equal((calls[2].options?.headers as Record<string, string>).Authorization, 'Bearer long');
  assert.ok(calls.every(call => !call.url.hostname.endsWith('facebook.com')));
});

test('supports single wrapped authorization response', async () => {
  const provider = new MetaProvider(settings, mockRequest([{ data: [{ access_token: 'short' }] }, { access_token: 'long' }, { user_id: '44', username: 'clinic' }]));
  assert.equal((await provider.exchange('code'))[0].instagramId, '44');
});

test('rejects ambiguous authorization before saving credentials', async () => {
  const provider = new MetaProvider(settings, mockRequest([{ data: [{ access_token: 'first' }, { access_token: 'second' }] }]));
  await assert.rejects(provider.exchange('code'), /ambígua/);
});

test('rejects missing token or malformed account identity', async () => {
  await assert.rejects(new MetaProvider(settings, mockRequest([{}])).exchange('code'), /não retornou a autorização/);
  await assert.rejects(new MetaProvider(settings, mockRequest([{ access_token: 'short' }, { access_token: 'long' }, { user_id: 'bad', username: 'clinic' }])).exchange('code'), /dados da conta/);
});

test('provider errors never disclose token or raw Meta response', async () => {
  const provider = new MetaProvider(settings, async () => Response.json({ error: 'secret-token' }, { status: 400 }));
  await assert.rejects(provider.exchange('code'), error => error instanceof Error && !error.message.includes('secret-token') && error.message.includes('configuração'));
});

test('direct login cannot query an unrelated account as Business Discovery', async () => {
  const provider = new MetaProvider(settings, mockRequest([{ user_id: '44', username: 'clinic' }]));
  await assert.rejects(provider.discover('someone_else', 'token', '44'), /contas profissionais conectadas/);
});

test('queries only the authorized Instagram account', async () => {
  const provider = new MetaProvider(settings, mockRequest([{ user_id: '44', username: 'clinic', followers_count: 200 }]));
  const profile = await provider.discover('clinic', 'token', '44');
  assert.equal(profile.id, '44'); assert.equal(profile.followers_count, 200);
});

test('requires separate Instagram credentials and safe redirect', () => {
  assert.equal(new MetaProvider({ ...settings, appSecret: '' }).configured, false);
  assert.throws(() => new MetaProvider({ ...settings, redirectUri: 'http://public.example/callback' }), /HTTPS/);
  assert.throws(() => new MetaProvider({ ...settings, redirectUri: 'https://public.example/callback?token=value' }), /Invalid/);
});
