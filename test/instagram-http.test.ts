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
  const options = { ...sessionOptions({}), sessionFile: join(directory, 'session.json'), delayMs: 1 };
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
  const options = { ...sessionOptions({}), sessionFile: join(directory, 'session.json'), delayMs: 1 };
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

test('profile discovery and metrics share one recent profile information response', async () => {
  const service = new InstagramService({} as any);
  let requests = 0;
  let release!: (value: Record<string, unknown>) => void;
  const response = new Promise<Record<string, unknown>>(resolve => { release = resolve; });
  const api = { json: async () => { requests++; return response; } };
  const fetch = (service as any).profileInfo.bind(service);
  const discovery = fetch(api, 'example');
  const metrics = fetch(api, 'example');
  assert.equal(requests, 1);
  release({ status: 'ok', data: { user: { username: 'example' } } });
  assert.deepEqual(await discovery, await metrics);
  await fetch(api, 'example');
  assert.equal(requests, 1);
});

test('post media comes directly from the API with no page navigation or DOM extraction', async () => {
  const saved: unknown[] = [];
  const service = new InstagramService({ saveMedia: async (media: unknown) => saved.push(media) } as any);
  const paths: string[] = [];
  (service as any).withApi = async (collect: (api: unknown) => Promise<unknown>) => collect({ json: async (path: string) => {
    paths.push(path); return { items: [{ code: 'Example1', pk: '123', caption: { text: 'Caption' },
      media_type: 1, image_versions2: { candidates: [{ url: 'https://example.invalid/image.jpg' }] }, comment_count: 2 }] };
  } });
  (service as any).withPage = () => { throw new Error('no browser page for media'); };
  const media = await service.media('Example1', 'post');
  assert.equal(media.caption, 'Caption');
  assert.equal(saved.length, 1);
  assert.equal(paths.length, 1);
  assert.match(paths[0], /^\/api\/v1\/media\/\d+\/info\/$/);
});

test('HTTP discovery checkpoints the cursor and resumes without a browser or resetting known links', async () => {
  let checkpoint: Record<string, unknown> | null = null;
  const known = new Map<string, any>();
  const paths: string[] = [];
  const snapshots: any[] = [];
  const item = (code: string) => ({ code, pk: code, media_type: 1,
    image_versions2: { candidates: [{ url: 'https://example.invalid/image.jpg' }] } });
  const database = {
    collection: () => ({ findOne: async () => checkpoint,
      updateOne: async (_filter: unknown, update: { $set: object }) => { checkpoint = update.$set; } }),
    discoveredLinks: async () => [...known.values()],
    captureLinks: async (links: any[]) => { for (const link of links) known.set(link.shortcode, link); },
    saveProfile: async (profile: unknown) => { snapshots.push(profile); },
  };
  const service = new InstagramService(database as any);
  const payloads = [{ items: [item('First')], more_available: true, next_max_id: 'next' },
    { items: [item('Second')], more_available: false }];
  (service as any).withApi = async (collect: (api: unknown) => Promise<unknown>) => collect({ json: async (path: string) => {
    paths.push(path);
    return path.includes('web_profile_info') ? { data: { user: { id: '123', username: 'example',
      full_name: 'Example', edge_owner_to_timeline_media: { count: 10 } } } } : payloads.shift();
  } });
  (service as any).withPage = () => { throw new Error('no browser during discovery'); };
  const first = await service.profile('example', '1');
  assert.equal(first.discoveryComplete, false);
  assert.equal((checkpoint as any).cursor, 'next');
  const last = await service.profile('example', '1');
  assert.equal(last.discoveryComplete, true, 'end of feed wins over reported post count');
  assert.equal(last.links.length, 2);
  assert.match(paths.at(-1)!, /max_id=next/);
  assert.equal((checkpoint as any).cursor, null);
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
