import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { APIRequestContext } from 'playwright';
import { InstagramHttp } from '../src/instagram-http';
import { InstagramSession, sessionOptions } from '../src/instagram-session';
import { ContentUnavailable } from '../src/instagram-content';
import { InstagramService } from '../src/instagram.service';

const state = { cookies: [
  { name: 'sessionid', value: 'private-session', domain: '.instagram.com', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'None' as const },
  { name: 'csrftoken', value: 'private-csrf', domain: '.instagram.com', path: '/', expires: -1, httpOnly: false, secure: true, sameSite: 'None' as const },
], origins: [] };
function context(data: unknown, status = 200) {
  const requests: Array<{ url: string; headers: Record<string, string> }> = [];
  let disposed = 0;
  const http = { storageState: async () => state, dispose: async () => undefined,
    get: async (url: string, options: { headers: Record<string, string> }) => {
      requests.push({ url, headers: options.headers });
      return { status: () => status, headers: () => ({ 'content-type': 'application/json', 'retry-after': '900' }),
        json: async () => data, dispose: async () => { disposed++; } };
    },
  } as unknown as APIRequestContext;
  return { http, requests, disposed: () => disposed };
}

test('HTTP client uses the captured API headers, applies pacing, and never logs cookies or cursors', async () => {
  const fixture = context({ comments: [], status: 'ok' });
  let waits = 0;
  const logs: unknown[] = [];
  const api = new InstagramHttp(fixture.http, async () => { waits++; }, fields => logs.push(fields));
  await api.json('/api/v1/media/123/comments/?min_id=private-cursor');
  assert.equal(fixture.requests[0].headers['x-csrftoken'], 'private-csrf');
  assert.equal(fixture.requests[0].headers['x-ig-app-id'], '936619743392459');
  assert.equal(waits, 1);
  assert.equal(fixture.disposed(), 1);
  assert.equal(JSON.stringify(logs).includes('private-'), false);
  await assert.rejects(api.json('//elsewhere.invalid/api/v1/'), ContentUnavailable);
  await assert.rejects(api.json('/api/v1/../../accounts/login/'), ContentUnavailable);
  assert.equal(fixture.requests.length, 1);
});

test('saved sessions perform multiple HTTP collections without launching a browser', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-http-'));
  const options = { ...sessionOptions({}), sessionFile: join(directory, 'session.json'), delayMs: 1, httpDelayMs: 1 };
  await writeFile(options.sessionFile, JSON.stringify(state));
  const fixture = context({ status: 'ok' });
  let clients = 0;
  const session = new InstagramSession(options, {
    launch: async () => { throw new Error('browser must not open'); },
    http: async () => { clients++; return fixture.http; },
  });
  t.after(async () => { await session.close(); await rm(directory, { recursive: true, force: true }); });
  await Promise.all([session.runApi(api => api.json('/api/v1/media/123/info/')),
    session.runApi(api => api.json('/api/v1/media/456/info/'))]);
  assert.equal(clients, 1);
  assert.equal(fixture.requests.length, 2);
  assert.equal(session.status().state, 'authenticated');
});

test('HTTP rate limiting persists cooldown and stops subsequent requests without browser fallback', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-http-limit-'));
  const options = { ...sessionOptions({}), sessionFile: join(directory, 'session.json'), delayMs: 1, httpDelayMs: 1 };
  await writeFile(options.sessionFile, JSON.stringify(state));
  const fixture = context(null, 429);
  const session = new InstagramSession(options, {
    launch: async () => { throw new Error('no browser fallback for rate limits'); }, http: async () => fixture.http,
  });
  t.after(async () => { await session.close(); await rm(directory, { recursive: true, force: true }); });
  const read = () => session.runApi(api => api.json('/api/v1/media/123/info/'));
  await assert.rejects(read());
  await assert.rejects(read());
  assert.equal(fixture.requests.length, 1);
  assert.equal(session.status().lastError, 'instagram_rate_limited');
  assert.ok(session.status().nextRetryAt);
});

test('idle maintenance with saved cookies never launches a browser', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-http-idle-'));
  const options = { ...sessionOptions({}), sessionFile: join(directory, 'session.json') };
  await writeFile(options.sessionFile, JSON.stringify(state));
  const session = new InstagramSession(options, { launch: async () => { throw new Error('browser must not open'); } });
  t.after(async () => { await session.close(); await rm(directory, { recursive: true, force: true }); });
  await session.maintain();
  assert.equal(session.status().lastError, null);
});

test('both metrics and collection HTTP contexts use the configured proxy and a reset closes old clients', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-tor-'));
  const proxy = { server: 'http://127.0.0.1:9080' };
  const options = { ...sessionOptions({}), proxy, sessionFile: join(directory, 'session.json'), delayMs: 1, httpDelayMs: 1 };
  await writeFile(options.sessionFile, JSON.stringify(state));
  const proxies: unknown[] = [];
  let closed = 0;
  const session = new InstagramSession(options, { http: async (_storage, actualProxy) => {
    proxies.push(actualProxy);
    const fixture = context({ status: 'ok' });
    fixture.http.dispose = async () => { closed++; };
    return fixture.http;
  } });
  t.after(async () => { await session.close(); await rm(directory, { recursive: true, force: true }); });
  await session.runMetricsApi(api => api.json('/api/v1/media/1/info/'));
  await session.runApi(api => api.json('/api/v1/media/1/info/'));
  await session.resetTransport();
  assert.equal(closed, 2);
  await session.runApi(api => api.json('/api/v1/media/1/info/'));
  assert.deepEqual(proxies, [proxy, proxy, proxy]);
});

test('expired HTTP session renews once in the browser then resumes HTTP', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-http-renew-'));
  const options = { ...sessionOptions({}), sessionFile: join(directory, 'session.json'),
    delayMs: 1, httpDelayMs: 1, email: 'test@example.invalid', password: 'private-password' };
  await writeFile(options.sessionFile, JSON.stringify(state));
  let browserState = structuredClone(state);
  let launches = 0;
  let logins = 0;
  let clients = 0;
  const browserContext = { cookies: async () => browserState.cookies, setDefaultTimeout: () => undefined,
    storageState: async () => browserState, clearCookies: async () => {
      browserState.cookies = browserState.cookies.filter(cookie => cookie.name !== 'sessionid');
    } };
  const session = new InstagramSession(options, {
    launch: async () => { launches++; return { isConnected: () => true, close: async () => undefined,
      newContext: async () => browserContext } as any; },
    login: async () => { logins++; browserState = structuredClone(state);
      browserState.cookies[0].value = 'renewed-session'; },
    http: async storage => { clients++;
      if (clients === 2) assert.equal(storage.cookies[0].value, 'renewed-session');
      return context(clients === 1 ? null : { status: 'ok' }, clients === 1 ? 401 : 200).http;
    },
  });
  t.after(async () => { await session.close(); await rm(directory, { recursive: true, force: true }); });
  assert.deepEqual(await session.runApi(api => api.json('/api/v1/media/123/info/')), { status: 'ok' });
  assert.equal(launches, 1);
  assert.equal(logins, 1);
  assert.equal(clients, 2);
});

test('session routes every HTTP request through the shared gate with metrics priority', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-shared-gate-'));
  const options = { ...sessionOptions({}), sessionFile: join(directory, 'session.json'), delayMs: 1, httpDelayMs: 1 };
  await writeFile(options.sessionFile, JSON.stringify(state));
  const fixture = context({ status: 'ok' });
  const session = new InstagramSession(options, { http: async () => fixture.http });
  const priorities: string[] = [];
  session.setRequestGate({ run: async (priority, operation) => { priorities.push(priority); return operation(); } });
  t.after(async () => { await session.close(); await rm(directory, { recursive: true, force: true }); });
  await session.runApi(async api => { await api.json('/api/v1/media/1/info/'); await api.json('/api/v1/media/2/info/'); });
  await session.runMetricsApi(api => api.json('/api/v1/users/web_profile_info/?username=example'));
  assert.deepEqual(priorities, ['collection', 'collection', 'metrics']);
  assert.equal(fixture.requests.length, 3);
});

test('a shared cooldown prevents a second profile session from issuing HTTP requests', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-shared-cooldown-'));
  const options = { ...sessionOptions({}), sessionFile: join(directory, 'session.json'), delayMs: 1, httpDelayMs: 1 };
  await writeFile(options.sessionFile, JSON.stringify(state));
  const fixture = context({ status: 'ok' });
  const session = new InstagramSession(options, { http: async () => fixture.http });
  session.setRequestGate({ run: async () => { throw new Error('shared pause'); } });
  t.after(async () => { await session.close(); await rm(directory, { recursive: true, force: true }); });
  await assert.rejects(session.runMetricsApi(api => api.json('/api/v1/users/web_profile_info/?username=example')));
  assert.equal(fixture.requests.length, 0);
});
