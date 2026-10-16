import test from 'node:test';
import assert from 'node:assert/strict';
import { insightRange, mapInsights } from '../src/account-insights';
import { MetaProvider } from '../src/meta-provider';
const now = Date.parse('2026-10-15T12:00:00Z');
const recent = { since: String(Math.floor(Date.now() / 1000) - 86400), until: String(Math.floor(Date.now() / 1000)) };
const settings = { appId: '123', appSecret: 'secret', version: 'v24.0', redirectUri: 'https://localhost:3002/connections/instagram/callback' };

test('missing insights remain unknown while genuine zero is retained', () => {
  const result = mapInsights({ data: [{ name: 'views', total_value: { value: 0 } }, { name: 'likes', total_value: { value: '23' } }] }, {});
  assert.equal(result.totals.views, 0); assert.equal(result.totals.reach, null); assert.equal(result.totals.likes, null);
  assert.deepEqual(result.reach, []);
});

test('uses period unique reach from Meta and does not sum daily unique accounts', () => {
  const result = mapInsights({ data: [{ name: 'reach', total_value: { value: 12 } }] }, { data: [{ name: 'reach', values: [
    { value: 10, end_time: '2026-10-13T00:00:00Z' }, { value: 9, end_time: '2026-10-14T00:00:00Z' },
  ] }] });
  assert.equal(result.totals.reach, 12); assert.equal(result.reach.length, 2);
});

test('accepts historical ranges and rejects malformed or oversized ranges, caps future end at now', () => {
  assert.deepEqual(insightRange('2026-10-01T00:00:00Z', '2026-10-16T00:00:00Z', now), {
    since: String(Date.parse('2026-10-01T00:00:00Z') / 1000), until: String(now / 1000),
  });
  assert.ok(insightRange('2026-01-01', '2026-01-02', now).since);
  for (const [from, to] of [['bad', '2026-10-14'], ['2026-10-15', '2026-10-14'], ['2025-01-01', '2026-10-14']])
    assert.throws(() => insightRange(from, to, now), /um ano/);
});

test('insights query uses Instagram endpoints and supported aggregation modes', async () => {
  const calls: URL[] = [];
  const request: typeof fetch = async input => { const url = new URL(String(input)); calls.push(url);
    return Response.json(url.searchParams.get('metric_type') === 'total_value'
      ? { data: [{ name: 'reach', total_value: { value: 8 } }] } : { data: [{ name: 'reach', values: [] }] }); };
  const result = await new MetaProvider(settings, request).insights('44', 'token', recent);
  assert.equal(result.status, 'available'); assert.equal(result.totals.reach, 8);
  assert.ok(calls.every(url => url.hostname === 'graph.instagram.com' && url.pathname.endsWith('/44/insights')));
  assert.equal(calls[0].searchParams.get('metric_type'), 'total_value'); assert.equal(calls[1].searchParams.get('metric_type'), 'time_series');
  assert.ok(!calls[0].searchParams.get('metric')?.includes('impressions'));
});

test('missing permission has an explicit recoverable state without zeroed metrics or raw provider errors', async () => {
  const provider = new MetaProvider(settings, async () => Response.json({ error: { code: 10, message: 'sensitive-error' } }, { status: 403 }));
  const result = await provider.insights('44', 'token', recent);
  assert.equal(result.status, 'permission_required'); assert.equal(result.totals.views, null);
  assert.ok(!JSON.stringify(result).includes('sensitive-error'));
});

test('failure to retrieve a daily series preserves available period totals', async () => {
  let count = 0;
  const provider = new MetaProvider(settings, async () => ++count === 1 ? Response.json({ data: [{ name: 'views', total_value: { value: 4 } }] }) : new Response(null, { status: 500 }));
  const result = await provider.insights('44', 'token', recent);
  assert.equal(result.status, 'available'); assert.equal(result.totals.views, 4); assert.deepEqual(result.reach, []);
});

test('independent chart sections request only their own Meta metrics', async () => {
  for (const section of ['totals', 'reach', 'growth'] as const) {
    const calls: URL[] = [];
    const provider = new MetaProvider(settings, async input => { const url = new URL(String(input)); calls.push(url); return Response.json({ data: [] }); });
    await provider.insights('44', 'token', recent, section);
    assert.equal(calls.length, 1);
    if (section === 'totals') assert.ok(calls[0].searchParams.get('metric')?.includes('total_interactions'));
    if (section === 'reach') assert.equal(calls[0].searchParams.get('metric'), 'reach');
    if (section === 'growth') assert.equal(calls[0].searchParams.get('metric'), 'follows_and_unfollows');
  }
});

test('independent chart sections retain missing-permission status', async () => {
  const provider = new MetaProvider(settings, async () => Response.json({ error: { code: 10 } }, { status: 403 }));
  for (const section of ['totals', 'reach', 'growth'] as const)
    assert.equal((await provider.insights('44', 'token', recent, section)).status, 'permission_required');
});
