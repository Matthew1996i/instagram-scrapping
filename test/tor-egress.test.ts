import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configuredLogins } from '../src/instagram-logins';
import { TorEgress, torOptions, verifyTorBrowser } from '../src/tor-egress';

test('fallback is available to every login but all start without a proxy', () => {
  const logins = configuredLogins({ EMAIL: 'a,b,c', SENHA: 'a,b,c', TOR_ENABLED: 'true' });
  assert.equal(logins.length, 3);
  for (const login of logins) {
    assert.equal(login.tor?.mode, 'fallback');
    assert.equal(login.proxy, undefined);
  }
  assert.throws(() => torOptions(1, { TOR_ENABLED: 'yes' }));
  assert.throws(() => torOptions(1, { TOR_ENABLED: 'true', TOR_MODE: 'unknown' }));
});

test('browser route verification fails closed and closes its diagnostic page', async () => {
  for (const isTor of [true, false]) {
    let closed = false;
    const context = { newPage: async () => ({
      goto: async () => ({ ok: () => true }),
      locator: () => ({ innerText: async () => JSON.stringify({ IsTor: isTor }) }),
      close: async () => { closed = true; },
    }) };
    if (isTor) await verifyTorBrowser(context as any);
    else await assert.rejects(verifyTorBrowser(context as any), /tor_browser_route_unverified/);
    assert.equal(closed, true);
  }
});

test('Tor is opt-in for exactly one configured login and rejects invalid configuration', () => {
  const env = { EMAIL: 'first,second', SENHA: 'one,two', TOR_LOGIN_INDEX: '2' };
  const [first, second] = configuredLogins(env);
  assert.equal(first.proxy, undefined);
  assert.equal(second.proxy?.server, 'http://127.0.0.1:9080');
  assert.equal(configuredLogins({ EMAIL: 'one', SENHA: 'one' })[0].proxy, undefined);
  assert.throws(() => configuredLogins({ ...env, TOR_LOGIN_INDEX: '3' }));
  assert.throws(() => torOptions(2, { ...env, TOR_LOGIN_INDEX: 'NaN' }));
  assert.throws(() => torOptions(2, { ...env, TOR_CONTROL_URL: 'https://example.invalid/' }));
  assert.throws(() => torOptions(2, { ...env, TOR_PROXY_URL: 'http://secret:password@localhost:1' }));
});

test('Tor controller authenticates requests and never treats unchanged IP or outage as success', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tor-control-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tokenFile = join(directory, 'token');
  await writeFile(tokenFile, 'a'.repeat(64));
  const options = { proxyServer: 'http://127.0.0.1:9080', controlUrl: 'http://127.0.0.1:9081', tokenFile };
  const responses = [new Response(JSON.stringify({ changed: false, exitIp: '192.0.2.1' }), { status: 409 }),
    new Response(JSON.stringify({ changed: true, exitIp: '192.0.2.2' })),
    new Response(JSON.stringify({ isTor: false, exitIp: '192.0.2.3' }))];
  const send = (async (_url: unknown, init: RequestInit) => {
    assert.equal((init.headers as any).authorization, `Bearer ${'a'.repeat(64)}`);
    assert.equal(init.redirect, 'error');
    if (!responses.length) throw new Error('connection refused');
    return responses.shift()!;
  }) as typeof fetch;
  const egress = new TorEgress(options, 2, send);
  assert.equal(await egress.rotate(), false);
  assert.equal(await egress.rotate(), true);
  await assert.rejects(egress.verify(), /tor_egress_unavailable/);
  assert.equal(await egress.rotate(), false);
});
