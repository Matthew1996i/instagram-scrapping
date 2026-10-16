import test from 'node:test';
import assert from 'node:assert/strict';
import { FacebookProvider } from '../src/facebook-provider';
const settings = { appId: '123', appSecret: 'secret', redirectUri: 'https://localhost:3002/connections/instagram/callback', version: 'v24.0' };
test('Facebook monitoring authorization requests only the discovery and Page permissions', () => {
  const url = new URL(new FacebookProvider(settings).authorizationUrl('state'));
  assert.equal(url.origin, 'https://www.facebook.com'); assert.equal(url.searchParams.get('state'), 'state');
  assert.equal(url.searchParams.get('scope'), 'instagram_basic,instagram_manage_insights,pages_show_list,pages_read_engagement');
});
test('Business Discovery queries a third-party professional profile with the workspace credential in a header', async () => {
  const provider = new FacebookProvider(settings, async (input, options) => {
    const url = new URL(String(input)); assert.equal(url.origin, 'https://graph.facebook.com');
    assert.equal(url.pathname, '/v24.0/44'); assert.match(url.searchParams.get('fields')!, /business_discovery.username\(observed\)/);
    assert.equal(url.searchParams.has('access_token'), false); assert.equal((options?.headers as Record<string, string>).authorization, 'Bearer token');
    return Response.json({ business_discovery: { id: '55', username: 'observed', followers_count: 0 } });
  });
  assert.equal((await provider.discover('observed', 'token', '44')).followers_count, 0);
});
test('authorization resolves Page-linked accounts with a long-lived user token', async () => {
  const responses = [{ access_token: 'short' }, { access_token: 'long' }, { data: [{ id: 'page', name: 'Page', instagram_business_account: { id: '44', username: 'Mine' } }] }];
  const accounts = await new FacebookProvider(settings, async () => Response.json(responses.shift())).exchange('code');
  assert.equal(accounts[0].token, 'long'); assert.equal(accounts[0].username, 'mine'); assert.equal(accounts[0].pageId, 'page');
});
test('missing or unrelated discovery responses never fall back to the authorized account', async () => {
  const provider = new FacebookProvider(settings, async () => Response.json({ business_discovery: { id: '44', username: 'mine' } }));
  await assert.rejects(provider.discover('other', 'token', '44'), /não confirmou/);
  await assert.rejects(provider.discover('other){}', 'token', '44'), /inválido/);
});
for (const [name, pages, permissions, reason] of [
  ['missing grants', [], [], 'page_permissions_required'],
  ['no selected Pages', [], ['pages_show_list', 'pages_read_engagement', 'instagram_basic'], 'no_pages_returned'],
  ['Page without visible Instagram', [{ id: 'page' }], ['pages_show_list', 'pages_read_engagement', 'instagram_basic'], 'page_instagram_unavailable'],
] as const) {
  test(`authorization distinguishes ${name}`, async () => {
    const responses = [{ access_token: 'short' }, { access_token: 'long' }, { data: pages }, { data: { app_id: settings.appId, is_valid: true, granular_scopes: [] } },
      { data: permissions.map(permission => ({ permission, status: 'granted' })) }];
    const provider = new FacebookProvider(settings, async () => Response.json(responses.shift()));
    await assert.rejects(provider.exchange('code'), (error: unknown) =>
      error instanceof Error && 'reason' in error && error.reason === reason);
  });
}
