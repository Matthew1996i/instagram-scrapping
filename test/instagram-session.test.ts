import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';
import { HttpException } from '@nestjs/common';
import { AuthFailure, SessionExpired } from '../src/auth-errors';
import { InstagramSession, sessionOptions } from '../src/instagram-session';

async function fixture(t: TestContext, initialCookie = false) {
  const dir = await mkdtemp(join(tmpdir(), 'instagram-session-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const options = { ...sessionOptions({}), sessionFile: join(dir, 'session.json'), email: 'test@example.invalid', password: 'private-password', delayMs: 1 };
  let cookie = initialCookie;
  let now = Date.now();
  let loginCount = 0;
  let launches = 0;
  let pageCount = 0;
  let navigationCount = 0;
  let loginsRunning = 0;
  let maxConcurrentLogins = 0;
  let rejectLogin: AuthFailure | null = null;
  let redirect = false;
  let challenge: 'captcha' | 'verification' | null = null;
  let solved = 0;
  const contexts: unknown[] = [];
  const context = {
    cookies: async () => cookie ? [{ name: 'sessionid', value: 'private-session', expires: -1 }] : [],
    clearCookies: async () => { cookie = false; },
    storageState: async () => ({ cookies: cookie ? [{ name: 'sessionid', value: 'private-session' }] : [], origins: [] }),
    setDefaultTimeout: () => undefined,
    newPage: async () => {
      pageCount++;
      let closed = false;
      const page = {
        login: false,
        goto: async () => {
          navigationCount++;
          page.login = redirect;
          redirect = false;
          return { status: () => 200, ok: () => true };
        },
        waitForLoadState: async () => undefined,
        isClosed: () => closed,
        removeAllListeners: () => undefined,
        on: () => undefined,
        close: async () => { closed = true; },
      };
      return page as unknown as Page;
    },
  } as unknown as BrowserContext;
  const runtime = {
    now: () => now,
    sleep: async (ms: number) => { now += ms; },
    launch: async () => {
      launches++;
      return {
        isConnected: () => true, close: async () => undefined,
        newContext: async (opts: unknown) => { contexts.push(opts); return context; },
      } as unknown as Browser;
    },
    login: async (_ctx: BrowserContext, credentials: { email: string; password: string }) => {
      assert.equal(credentials.email, options.email);
      assert.equal(credentials.password, options.password);
      loginCount++;
      loginsRunning++;
      maxConcurrentLogins = Math.max(maxConcurrentLogins, loginsRunning);
      await new Promise<void>((done) => setImmediate(done));
      loginsRunning--;
      if (rejectLogin) throw rejectLogin;
      cookie = true;
    },
    inspect: async (page: Page) => ({ challenge, login: (page as unknown as { login: boolean }).login, rejected: false }),
    resolveChallenge: async () => { solved++; challenge = null; },
  };
  const session = new InstagramSession(options, runtime);
  t.after(() => session.close());
  return {
    session, runtime, options, contexts,
    count: () => ({ loginCount, launches, pageCount, navigationCount, maxConcurrentLogins, solved }),
    expire: () => { cookie = false; },
    redirect: () => { redirect = true; },
    challenge: (value: typeof challenge) => { challenge = value; },
    reject: (error: AuthFailure | null) => { rejectLogin = error; },
    advance: (ms: number) => { now += ms; },
  };
}

const read = (session: InstagramSession) => session.run('https://www.instagram.com/', async () => 'collected');

test('profile discovery resumes on its retained page and closes it when complete', async t => {
  const f = await fixture(t, true);
  const url = 'https://www.instagram.com/example/';
  const extract = async () => ({ discoveryComplete: false });
  const retain = (result: { discoveryComplete: boolean }) => !result.discoveryComplete;
  await f.session.run(url, extract, undefined, retain);
  await f.session.run(url, extract, undefined, retain);
  assert.equal(f.count().pageCount, 1);
  assert.equal(f.count().navigationCount, 1);
  await f.session.run(url, async () => ({ discoveryComplete: true }), undefined, retain);
  await f.session.run(url, extract, undefined, retain);
  assert.equal(f.count().pageCount, 2);
  assert.equal(f.count().navigationCount, 2);
});

test('first rate limit pauses the profile scan without closing its browser page', async t => {
  const f = await fixture(t, true);
  const url = 'https://www.instagram.com/example/';
  const retain = (result: { discoveryComplete: boolean }) => !result.discoveryComplete;
  await assert.rejects(f.session.run(url, async () => {
    throw new AuthFailure('instagram_rate_limited');
  }, undefined, retain), reason('instagram_rate_limited'));
  assert.equal(f.count().pageCount, 1);
  assert.equal(f.count().launches, 1);
  await assert.rejects(f.session.run(url, async () => ({ discoveryComplete: false }), undefined, retain),
    reason('instagram_rate_limited'));
  assert.equal(f.count().pageCount, 1);
  f.advance(15 * 60_000 + 1);
  await f.session.run(url, async () => ({ discoveryComplete: false }), undefined, retain);
  assert.equal(f.count().pageCount, 1);
  assert.equal(f.count().navigationCount, 1);
  assert.equal(f.count().launches, 1);
});
function reason(expected: string) {
  return (error: unknown) => error instanceof HttpException && (error.getResponse() as { reason: string }).reason === expected;
}

test('logs in from credentials, persists successful session and serializes simultaneous requests', async (t) => {
  const f = await fixture(t);
  assert.deepEqual(await Promise.all([read(f.session), read(f.session), read(f.session)]), ['collected', 'collected', 'collected']);
  assert.equal(f.count().loginCount, 1);
  assert.equal(f.count().maxConcurrentLogins, 1);
  assert.equal(f.session.status().state, 'authenticated');
  assert.ok((await readFile(f.options.sessionFile, 'utf8')).includes('sessionid'));
  assert.ok(!JSON.stringify(f.session.status()).includes(f.options.password));
  assert.ok(!JSON.stringify(f.session.status()).includes(f.options.email));
});

test('uses existing cookies without submitting credentials, and logs in again on expiry', async (t) => {
  const f = await fixture(t, true);
  await read(f.session);
  assert.equal(f.count().loginCount, 0);
  f.expire();
  await read(f.session);
  assert.equal(f.count().loginCount, 1);
});

test('metrics HTTP runner completes alongside a long collection and shares account cooldown', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'instagram-metrics-runner-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sessionFile = join(dir, 'session.json');
  const storage = { cookies: [{ name: 'sessionid', value: 'test-session', domain: '.instagram.com',
    path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' as const }], origins: [] };
  await writeFile(sessionFile, JSON.stringify(storage));
  const options = { ...sessionOptions({}), sessionFile, delayMs: 1, httpDelayMs: 1 };
  let contexts = 0;
  const runtime = { http: async () => {
    contexts++;
    return { storageState: async () => storage, get: async () => ({
      headers: () => ({ 'content-type': 'application/json' }), status: () => 200,
      json: async () => ({ status: 'ok', followers: 123 }), dispose: async () => undefined,
    }), dispose: async () => undefined } as unknown as import('playwright').APIRequestContext;
  } };
  const session = new InstagramSession(options, runtime);
  t.after(() => session.close());
  let release!: () => void;
  let collectionStarted!: () => void;
  const started = new Promise<void>(resolve => { collectionStarted = resolve; });
  const collection = session.runApi(async () => {
    collectionStarted();
    await new Promise<void>(resolve => { release = resolve; });
    return 'collected';
  });
  await started;
  const metric = await session.runMetricsApi(api => api.json('/api/v1/users/web_profile_info/?username=example'));
  assert.equal(metric.followers, 123);
  assert.equal(contexts, 2);
  await assert.rejects(session.runMetricsApi(async () => {
    throw new AuthFailure('instagram_rate_limited');
  }), reason('instagram_rate_limited'));
  release();
  assert.equal(await collection, 'collected');
  assert.equal(session.status().state, 'cooldown');
  assert.equal(session.status().lastError, 'instagram_rate_limited');
});

test('login redirect with a stale cookie triggers one relogin and replays the operation', async (t) => {
  const f = await fixture(t, true);
  f.redirect();
  assert.equal(await read(f.session), 'collected');
  assert.equal(f.count().loginCount, 1);
});

test('session expiry during data extraction is recovered once without an infinite replay', async (t) => {
  const f = await fixture(t, true);
  let extracts = 0;
  assert.equal(await f.session.run('https://www.instagram.com/', async () => {
    if (++extracts === 1) throw new SessionExpired();
    return 'recovered';
  }), 'recovered');
  assert.equal(f.count().loginCount, 1);
  await assert.rejects(f.session.run('https://www.instagram.com/', async () => { throw new SessionExpired(); }), reason('session_expired_after_login'));
  assert.equal(f.count().loginCount, 2);
});

test('wrong password blocks further submissions, preserves old snapshot and survives process restart', async (t) => {
  const f = await fixture(t);
  await writeFile(f.options.sessionFile, JSON.stringify({ cookies: [], origins: [], marker: 'previous' }));
  f.reject(new AuthFailure('credentials_rejected', undefined, true));
  await assert.rejects(read(f.session), reason('credentials_rejected'));
  await assert.rejects(read(f.session), reason('credentials_rejected'));
  assert.equal(f.count().loginCount, 1);
  assert.ok((await readFile(f.options.sessionFile, 'utf8')).includes('previous'));
  const saved = await readFile(`${f.options.sessionFile}.status.json`, 'utf8');
  assert.ok(!saved.includes('private-'));
  const restarted = new InstagramSession(f.options, f.runtime);
  t.after(() => restarted.close());
  await assert.rejects(read(restarted), reason('credentials_rejected'));
  assert.equal(f.count().loginCount, 1);
  assert.equal(restarted.status().state, 'blocked');
});

test('transient failures apply cooldown and background maintenance recovers after the delay', async (t) => {
  const f = await fixture(t);
  f.reject(new AuthFailure('login_unavailable'));
  await assert.rejects(read(f.session), reason('login_unavailable'));
  await f.session.maintain();
  assert.equal(f.count().loginCount, 1);
  f.advance(f.options.retryMs + 1);
  f.reject(null);
  await f.session.maintain();
  assert.equal(f.count().loginCount, 2);
  assert.equal(f.session.status().state, 'authenticated');
  assert.equal(f.session.status().attempts, 0);
  await f.session.maintain();
  assert.equal(f.count().loginCount, 2);
});

test('CAPTCHA failures stop at the configured budget and expose only sanitized status', async (t) => {
  const f = await fixture(t);
  f.reject(new AuthFailure('captcha_audio_blocked', 'captcha'));
  for (let n = 0; n < f.options.maxFailures; n++) {
    await assert.rejects(read(f.session), reason('captcha_audio_blocked'));
    f.advance(3_600_001);
  }
  await assert.rejects(read(f.session), reason('captcha_audio_blocked'));
  assert.equal(f.count().loginCount, 3);
  assert.equal(f.session.status().state, 'blocked');
  assert.equal(f.session.status().challenge?.kind, 'captcha');
  assert.equal(f.session.status().nextRetryAt, null);
});

test('CAPTCHA on an existing session is resolved before collecting, without a new password submission', async (t) => {
  const f = await fixture(t, true);
  f.challenge('captcha');
  assert.equal(await read(f.session), 'collected');
  assert.equal(f.count().solved, 1);
  assert.equal(f.count().loginCount, 0);
});

test('missing credentials and corrupt persisted retry state do not cause repeated login attempts', async (t) => {
  const f = await fixture(t);
  const missing = new InstagramSession({ ...f.options, email: '' }, f.runtime);
  t.after(() => missing.close());
  await assert.rejects(read(missing), reason('credentials_missing'));
  assert.equal(f.count().loginCount, 0);
  await writeFile(`${f.options.sessionFile}.status.json`, '{malformed');
  const restarted = new InstagramSession(f.options, f.runtime);
  t.after(() => restarted.close());
  await assert.rejects(read(restarted), reason('auth_state_unreadable'));
  assert.equal(f.count().loginCount, 0);
});

test('explicit session reload clears blocked state and validates with credentials on maintenance', async (t) => {
  const f = await fixture(t);
  f.reject(new AuthFailure('credentials_rejected', undefined, true));
  await assert.rejects(read(f.session), reason('credentials_rejected'));
  f.reject(null);
  await f.session.reload();
  await f.session.maintain();
  assert.equal(f.session.status().state, 'authenticated');
  assert.equal(f.count().loginCount, 2);
});

test('rate limit respects Retry-After across restart and cannot be cleared by reload', async t => {
  const f = await fixture(t, true);
  await assert.rejects(f.session.run('https://www.instagram.com/', async () => {
    throw new AuthFailure('instagram_rate_limited', undefined, false, 7_200_000);
  }), reason('instagram_rate_limited'));
  assert.equal(Date.parse(f.session.status().nextRetryAt!) - f.runtime.now(), 7_200_000);
  await assert.rejects(f.session.reload(), reason('instagram_rate_limited'));
  const restarted = new InstagramSession(f.options, f.runtime);
  t.after(() => restarted.close());
  const before = f.count();
  const restored = await restarted.readStatus();
  assert.equal(restored.state, 'cooldown');
  assert.equal(restored.nextRetryAt, f.session.status().nextRetryAt);
  assert.deepEqual(f.count(), before, 'restoring the pause must not open a browser or contact Instagram');
  await assert.rejects(read(restarted), reason('instagram_rate_limited'));
  assert.equal(f.count().loginCount, 0);
  f.advance(7_200_001);
  await read(restarted);
  assert.equal(restarted.status().state, 'authenticated');
});

test('request failures retry briefly without consuming the rate-limit escalation', async t => {
  const f = await fixture(t, true);
  for (const delay of [f.options.retryMs, f.options.retryMs * 2, f.options.retryMs * 4, f.options.retryMs * 8]) {
    await assert.rejects(f.session.run('https://www.instagram.com/', async () => {
      throw new Error('temporary navigation failure');
    }), reason('instagram_request_failed'));
    assert.equal(f.session.status().state, 'cooldown');
    assert.equal(Date.parse(f.session.status().nextRetryAt!) - f.runtime.now(), Math.min(delay, 300_000));
    f.advance(Math.min(delay, 300_000) + 1);
  }
  await assert.rejects(f.session.run('https://www.instagram.com/', async () => {
    throw new AuthFailure('instagram_rate_limited');
  }), reason('instagram_rate_limited'));
  assert.equal(Date.parse(f.session.status().nextRetryAt!) - f.runtime.now(), 15 * 60_000);
});

test('an old generic blocked state migrates to a retryable cooldown', async t => {
  const f = await fixture(t, true);
  await writeFile(`${f.options.sessionFile}.status.json`, JSON.stringify({ failures: 3,
    reason: 'instagram_request_failed', blocked: true, nextRetryAt: null,
    rateLimitFailures: 0, challenge: null }));
  await assert.rejects(read(f.session), reason('instagram_request_failed'));
  assert.equal(f.session.status().state, 'cooldown');
  assert.equal(Date.parse(f.session.status().nextRetryAt!) - f.runtime.now(), f.options.retryMs);
  f.advance(f.options.retryMs + 1);
  await read(f.session);
  assert.equal(f.session.status().state, 'authenticated');
});
