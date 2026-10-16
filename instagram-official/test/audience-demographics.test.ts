import test from 'node:test';
import assert from 'node:assert/strict';
import { demographicParameters, mapDemographicSegments } from '../src/audience-demographics';
import { MetaProvider } from '../src/meta-provider';
const settings = { appId: '123', appSecret: 'secret', version: 'v24.0', redirectUri: 'https://localhost:3002/callback' };

test('demographics validate supported audiences and native timeframes without inventing a state breakdown', () => {
  assert.equal(demographicParameters('engaged', 'this_week')?.metric, 'engaged_audience_demographics');
  assert.equal(demographicParameters('followers', 'this_month')?.metric, 'follower_demographics');
  assert.equal(demographicParameters('engaged', 'last_90_days'), null);
  assert.equal(demographicParameters('invalid', 'this_week'), null);
});

test('segments map the requested dimension rather than timeframe and preserve native zero', () => {
  const result = mapDemographicSegments({ data: [{ name: 'follower_demographics', total_value: { breakdowns: [
    { dimension_keys: ['timeframe', 'city'], results: [
      { dimension_values: ['THIS_WEEK', 'Campinas, São Paulo'], value: 4 },
      { dimension_values: ['THIS_WEEK', 'São Paulo, São Paulo'], value: 10 },
      { dimension_values: ['THIS_WEEK', 'Santos, São Paulo'], value: 0 },
      { dimension_values: ['THIS_WEEK', 'Invalid'], value: '3' },
    ] },
  ] } }] }, 'follower_demographics', 'city');
  assert.deepEqual(result.map(row => row.value), [10, 4, 0]);
  assert.equal(result[0].label, 'São Paulo, São Paulo');
  assert.deepEqual(mapDemographicSegments({}, 'follower_demographics', 'city'), []);
});

test('demographics fetch native independent dimensions without unsupported custom dates or state aggregation', async () => {
  const urls: URL[] = [];
  const provider = new MetaProvider(settings, async input => {
    const url = new URL(String(input)); urls.push(url);
    const dimension = url.searchParams.get('breakdown')!;
    return Response.json({ data: [{ name: 'engaged_audience_demographics', total_value: { breakdowns: [{
      dimension_keys: ['timeframe', dimension], results: [{ dimension_values: ['THIS_WEEK', dimension === 'country' ? 'BR' : 'Sample'], value: 3 }],
    }] } }] });
  });
  const result = await provider.demographics('44', 'token', 'engaged', 'this_week');
  assert.equal(result.status, 'available'); assert.equal(result.segments.country[0].label, 'BR');
  assert.equal(urls.length, 4);
  assert.ok(urls.every(url => url.hostname === 'graph.instagram.com' && url.searchParams.get('period') === 'lifetime'
    && url.searchParams.get('timeframe') === 'this_week' && !url.searchParams.has('since') && !url.searchParams.has('until')));
  assert.deepEqual(urls.map(url => url.searchParams.get('breakdown')), ['city', 'country', 'age', 'gender']);
});

test('unavailable and missing-permission demographics stay empty without leaking provider payloads', async () => {
  const unavailable = new MetaProvider(settings, async () => Response.json({ data: [] }));
  const result = await unavailable.demographics('44', 'token', 'engaged', 'this_week');
  assert.equal(result.status, 'unavailable'); assert.deepEqual(result.segments.city, []);
  const denied = new MetaProvider(settings, async () => Response.json({ error: { code: 10, message: 'private-provider-detail' } }, { status: 403 }));
  const permission = await denied.demographics('44', 'token', 'engaged', 'this_week');
  assert.equal(permission.status, 'permission_required'); assert.ok(!JSON.stringify(permission).includes('private-provider-detail'));
});
