import { HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { chromium as playwrightChromium, request, type APIRequestContext, type Browser, type BrowserContext, type Page } from 'playwright';
import { chromium } from 'patchright';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { positiveInteger } from './config';
import { AuthFailure, authException, SessionExpired } from './auth-errors';
import { hasSession, INSTAGRAM_ORIGIN, loginWithPassword, pageAuthState, resolvePageChallenge } from './browser-auth';
import { ContentUnavailable, type InstagramApi } from './instagram-content';
import { InstagramHttp } from './instagram-http';
import { InstagramGraphql } from './instagram-graphql';
import { controlledHttp } from './adaptive-http';
import { solveLocalCaptcha } from './local-captcha';
import type { ChallengeKind } from './challenge';
import { logger } from './logging';
import type { RequestGate } from './login-request-gate';
import { bindPacing, CollectionPacer, pace, retryAfterMs } from './collection-pacing';
import { ProfileTurnQueue, type SessionPriority } from './profile-turn-queue';
import { migrateBrowserProfile } from './browser-profile-storage';
import { waitForManualLogin } from './manual-login';
import { verifyTorBrowser, type TorOptions } from './tor-egress';

export function sessionOptions(env: NodeJS.ProcessEnv = process.env) {
  return {
    sessionFile: resolve(env.SESSION_FILE || './data/instagram-auth.json'),
    email: env.EMAIL?.trim() || '', password: env.SENHA || '',
    headless: env.HEADLESS !== 'false',
    profileDir: resolve(env.AUTOMATION_PROFILE_DIR || './data/automation-profile'),
    audioUrl: env.CAPTCHA_AUDIO_URL || undefined,
    delayMs: positiveInteger(env.REQUEST_DELAY_MS, 10000, 'REQUEST_DELAY_MS'),
    httpDelayMs: positiveInteger(env.HTTP_REQUEST_DELAY_MS, 10000, 'HTTP_REQUEST_DELAY_MS'),
    rateLimitMs: positiveInteger(env.RATE_LIMIT_COOLDOWN_SECONDS, 3600, 'RATE_LIMIT_COOLDOWN_SECONDS') * 1000,
    retryMs: positiveInteger(env.LOGIN_RETRY_SECONDS, 60, 'LOGIN_RETRY_SECONDS') * 1000,
    maxFailures: positiveInteger(env.LOGIN_MAX_ATTEMPTS, 3, 'LOGIN_MAX_ATTEMPTS'),
    checkMs: positiveInteger(env.SESSION_CHECK_SECONDS, 900, 'SESSION_CHECK_SECONDS') * 1000,
  };
}

type Proxy = { server: string };
type Options = ReturnType<typeof sessionOptions> & { seedSessionFile?: string; legacyProfileDir?: string; account?: string; proxy?: Proxy; tor?: TorOptions };
type FailureState = {
  failures: number; reason: string | null; blocked: boolean; nextRetryAt: string | null;
  rateLimitFailures: number;
  challenge: { kind: ChallengeKind; detectedAt: string } | null;
  sessionRejected?: boolean;
};
const emptyFailure = (): FailureState => ({ failures: 0, reason: null, blocked: false, nextRetryAt: null,
  rateLimitFailures: 0, challenge: null });
export const rateLimitCooldownMs = (failures: number) =>
  [15, 45, 60, 180][Math.min(Math.max(failures - 1, 0), 3)] * 60_000;

const defaultRuntime = {
  launch: async (headless: boolean, profileDir: string, proxy?: Proxy): Promise<Browser> => {
    const context = await chromium.launchPersistentContext(profileDir, {
      headless, viewport: null, executablePath: playwrightChromium.executablePath(), proxy,
    });
    return context.browser() as unknown as Browser;
  },
  http: (storageState: Awaited<ReturnType<BrowserContext['storageState']>>, proxy?: Proxy) => request.newContext({ storageState, proxy }),
  login: loginWithPassword,
  inspect: pageAuthState,
  resolveChallenge: resolvePageChallenge,
  solve: solveLocalCaptcha,
  manualLogin: waitForManualLogin,
  verifyTorBrowser,
  now: () => Date.now(),
  sleep: (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
};

// Owns one browser and serializes all operations for this account, including session refresh.
export class InstagramSession {
  private browser?: Browser;
  private context?: BrowserContext;
  private http?: APIRequestContext;
  private readonly retainedPages = new Map<string, Page>();
  private tail: Promise<unknown> = Promise.resolve();
  private readonly turns = new ProfileTurnQueue();
  private pending = 0;
  private closing = false;
  private loaded = false;
  private loadingFailure?: Promise<void>;
  private savedSessionReload?: Promise<unknown>;
  private validateOnMaintain = false;
  private failure = emptyFailure();
  private state: 'uninitialized' | 'authenticating' | 'authenticated' | 'cooldown' | 'blocked' | 'closed' = 'uninitialized';
  private readonly pacer: CollectionPacer;
  private verifiedAt: number | null = null;
  private importSavedState = false;
  private useTor = false;
  private manualLogin?: { state: 'queued' | 'waiting' | 'completed' | 'failed'; expiresAt: string | null; reason: string | null };
  private manualAbort?: AbortController;
  private readonly runtime: typeof defaultRuntime;
  private readonly stateFile: string;
  private readonly log;

  constructor(private readonly options: Options = sessionOptions(), runtime: Partial<typeof defaultRuntime> = {},
    sharedPacer?: CollectionPacer) {
    this.runtime = { ...defaultRuntime, ...runtime };
    this.log = logger().child({component:'authentication',account: options.account ?? 'default'});
    this.pacer = sharedPacer ?? new CollectionPacer(options.delayMs, this.runtime.now, this.runtime.sleep);
    this.stateFile = `${options.sessionFile}.status.json`;
    this.useTor = options.tor?.mode === 'always';
  }

  private requestGate?: RequestGate;
  setRequestGate(gate: RequestGate) { this.requestGate = gate; }
  private get proxy(): Proxy | undefined {
    return this.useTor && this.options.tor ? { server: this.options.tor.proxyServer } : this.options.proxy;
  }

  private api(http: APIRequestContext, priority: 'metrics' | 'collection', batch = false) {
    const api = new InstagramHttp(http, () => batch ? Promise.resolve(this.assertAllowed()) : this.pacer.wait(() => this.assertAllowed(), this.options.httpDelayMs),
      fields => this.log.info({ ...fields, runner: priority }, 'instagram_http_request'));
    const graphql = new InstagramGraphql(http, async () => {
      this.assertAllowed(); this.requestGate?.check?.();
      if (batch && priority === 'collection') await this.requestGate?.yieldToMetrics?.();
    },
      fields => this.log.info({ ...fields, runner: priority }, 'instagram_graphql_request'));
    return { json: (path: string) => this.requestGate && !batch
      ? this.requestGate.run(priority, () => api.json(path)) : api.json(path),
      graphql: (operation: Parameters<InstagramGraphql['query']>[0], variables: Record<string, unknown>) =>
        this.requestGate && !batch ? this.requestGate.run(priority, () => graphql.query(operation, variables),
          priority === 'metrics', operation)
          : graphql.query(operation, variables) };
  }

  status() {
    return {
      filePresent: existsSync(this.options.sessionFile), file: this.options.sessionFile,
      transport: this.useTor ? 'tor' : 'direct',
      state: this.manualLogin?.state === 'queued' || this.manualLogin?.state === 'waiting' ? 'authenticating' : this.state,
      manualLogin: this.manualLogin ?? null, credentialsConfigured: !!(this.options.email && this.options.password),
      captchaSolver: this.options.audioUrl ? 'local-audio' : 'checkbox-only',
      attempts: this.failure.failures, nextRetryAt: this.failure.nextRetryAt,
      lastError: this.failure.reason, challenge: this.failure.challenge,
      lastAuthenticatedAt: this.verifiedAt === null ? null : new Date(this.verifiedAt).toISOString(),
      reauthenticationRequired: Boolean(this.failure.sessionRejected),
      requestIntervalMs: this.options.delayMs,
      httpRequestIntervalMs: this.options.httpDelayMs,
    };
  }

  private enqueue<T>(job: () => Promise<T>, owner = '', priority: SessionPriority = 'collection'): Promise<T> {
    this.pending++;
    const task = this.turns.add(owner, priority, async () => {
      if (this.closing) throw new ServiceUnavailableException('Instagram session is shutting down');
      return job();
    }).finally(() => { this.pending--; });
    this.tail = this.turns.whenIdle();
    return task;
  }

  private async writeJson(file: string, value: unknown): Promise<void> {
    await mkdir(dirname(file), { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
    await rename(temp, file);
  }

  async readStatus() {
    await this.loadFailure();
    if (this.failure.blocked && this.failure.challenge && !this.closing) {
      const saved = await stat(this.options.sessionFile).catch(() => undefined);
      if (saved && saved.mtimeMs > Date.parse(this.failure.challenge.detectedAt)) {
        // The operator CLI exports only after confirming the login. Reload its
        // newer cookies; Redis still enforces any platform cooldown.
        this.savedSessionReload ??= this.reload().finally(() => { this.savedSessionReload = undefined; });
        await this.savedSessionReload;
        this.log.info({ event: 'manual_session_update_detected' }, 'manual_session_update_detected');
      }
    }
    return this.status();
  }

  private async loadFailure(): Promise<void> {
    if (this.loaded) return;
    // The dispatcher and a worker can restore this state concurrently at startup.
    this.loadingFailure ??= this.restoreFailure();
    await this.loadingFailure;
  }

  private async restoreFailure(): Promise<void> {
    if (this.options.tor?.mode === 'fallback') {
      try {
        const route = JSON.parse(await readFile(`${this.options.sessionFile}.transport.json`, 'utf8'));
        if (route.transport !== 'tor') throw new Error('invalid transport');
        this.useTor = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new AuthFailure('transport_state_unreadable', undefined, true);
      }
    }
    try {
      const data = JSON.parse(await readFile(this.stateFile, 'utf8')) as FailureState;
      if (!Number.isSafeInteger(data.failures) || data.failures < 0 || typeof data.blocked !== 'boolean' ||
          !(data.reason === null || (typeof data.reason === 'string' && /^[a-z_]{1,80}$/.test(data.reason))) ||
          !(data.nextRetryAt === null || (typeof data.nextRetryAt === 'string' && Number.isFinite(Date.parse(data.nextRetryAt)))) ||
          !(data.challenge === null || (['captcha', 'verification'].includes(data.challenge.kind) &&
            Number.isFinite(Date.parse(data.challenge.detectedAt))))) throw new Error('invalid state');
      this.failure = data;
      data.rateLimitFailures = Number.isSafeInteger(data.rateLimitFailures) && data.rateLimitFailures >= 0
        ? data.rateLimitFailures : 0;
      // A navigation error is not evidence of a platform rate limit.
      if (data.blocked && data.reason === 'instagram_request_failed') {
        data.blocked = false;
        data.nextRetryAt = new Date(this.runtime.now() + Math.min(this.options.retryMs, 300_000)).toISOString();
        await this.writeJson(this.stateFile, data);
      }
      if (data.failures) this.state = data.blocked ? 'blocked' : 'cooldown';
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.failure = { ...emptyFailure(), reason: 'auth_state_unreadable', blocked: true };
        this.state = 'blocked';
      }
    }
    this.loaded = true;
  }

  private assertAllowed(): void {
    this.requestGate?.check?.();
    // Redis owns migrated rate-limit state; stale per-profile files cannot override recovery.
    if (this.requestGate && this.failure.reason === 'instagram_rate_limited') return;
    if (this.failure.blocked || (this.failure.nextRetryAt && Date.parse(this.failure.nextRetryAt) > this.runtime.now())) {
      throw authException(this.failure.reason || 'login_cooldown', this.failure.challenge?.kind, this.failure.nextRetryAt);
    }
  }

  private async fail(error: AuthFailure): Promise<never> {
    if (error.code === 'instagram_rate_limited' && this.failure.reason === error.code &&
      this.failure.nextRetryAt && Date.parse(this.failure.nextRetryAt) > this.runtime.now())
      throw authException(error.code, error.challenge, this.failure.nextRetryAt);
    const failures = this.failure.failures + 1;
    const rateLimited = error.code === 'instagram_rate_limited';
    const requestFailed = ['instagram_request_failed', 'browser_unavailable',
      'login_navigation_unavailable', 'page_not_ready'].includes(error.code);
    const transient = rateLimited || requestFailed;
    const rateLimitFailures = this.failure.rateLimitFailures + (rateLimited ? 1 : 0);
    const blocked = error.permanent || (!transient && failures >= this.options.maxFailures);
    const delay = Math.max(error.retryAfterMs, rateLimited ? rateLimitCooldownMs(rateLimitFailures)
      : requestFailed ? Math.min(this.options.retryMs * 2 ** Math.min(failures - 1, 4), 300_000)
      : Math.min(this.options.retryMs * 2 ** (failures - 1), 3_600_000));
    this.failure = {
      failures, rateLimitFailures, reason: error.code, blocked,
      sessionRejected: this.failure.sessionRejected,
      nextRetryAt: blocked ? null : new Date(this.runtime.now() + delay).toISOString(),
      challenge: error.challenge ? { kind: error.challenge, detectedAt: new Date(this.runtime.now()).toISOString() } : null,
    };
    this.state = blocked ? 'blocked' : 'cooldown';
    this.log.warn({ event: rateLimited ? 'instagram_block_detected' : 'authentication_failed',
      reason: error.code, attempts: failures, blocked, cooldownSeconds: blocked ? null : Math.ceil(delay / 1000),
      instagramRetryAfterSeconds: error.retryAfterMs > 0 ? Math.ceil(error.retryAfterMs / 1000) : null,
      retryAt: this.failure.nextRetryAt, browserKeptOpen: !!this.browser?.isConnected() },
    rateLimited ? 'instagram_block_detected' : 'authentication_failed');
    // Keep failed authentication attempts out of the successful session snapshot.
    await this.writeJson(this.stateFile, this.failure).catch(() => {
      this.failure.blocked = true;
      this.failure.nextRetryAt = null;
      this.failure.reason = 'auth_state_write_failed';
      this.state = 'blocked';
    });
    throw authException(this.failure.reason!, error.challenge, this.failure.nextRetryAt);
  }

  private async savedStorage(): Promise<Awaited<ReturnType<BrowserContext['storageState']>> | undefined> {
      try {
        return JSON.parse(await readFile(this.options.sessionFile, 'utf8'));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT' && this.options.seedSessionFile) {
          try { return JSON.parse(await readFile(this.options.seedSessionFile, 'utf8')); }
          catch (seedError) {
            if ((seedError as NodeJS.ErrnoException).code !== 'ENOENT' && !(seedError instanceof SyntaxError))
              throw new AuthFailure('session_file_unreadable', undefined, true);
          }
        }
        else if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw new AuthFailure('session_file_unreadable', undefined, true);
        }
      }
    return undefined;
  }

  private async getContext(): Promise<BrowserContext> {
    if (this.context && this.browser?.isConnected()) {
      if (this.http) await this.context.addCookies((await this.http.storageState()).cookies);
      return this.context;
    }
    this.context = undefined;
    this.retainedPages.clear();
    try {
      await migrateBrowserProfile(this.options.profileDir, this.options.legacyProfileDir);
      this.browser = await this.runtime.launch(this.options.headless, this.options.profileDir, this.proxy);
      const storageState = await this.savedStorage();
      this.context = this.browser.contexts?.()[0];
      if (this.context) {
        // A running persistent profile may be newer than the last exported snapshot.
        if (storageState && (this.importSavedState || !(await hasSession(this.context))))
          await this.context.setStorageState(storageState);
      } else {
        this.context = await this.browser.newContext({ storageState, locale: 'en-US', proxy: this.proxy });
      }
      this.context.setDefaultTimeout(15_000);
      if (this.useTor) {
        await this.runtime.verifyTorBrowser(this.context);
        this.log.info({ event: 'tor_browser_verified' }, 'tor_browser_verified');
      }
      this.importSavedState = false;
      return this.context;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      this.log.warn({ event: 'instagram_browser_initialization_failed',
        profileInUse: /SingletonLock|ProcessSingleton|profile.*in use/i.test(message),
        browserClosed: /closed|crashed/i.test(message),
        timeout: /timeout/i.test(message), torVerification: /tor_browser_route_unverified/.test(message) },
        'instagram_browser_initialization_failed');
      await this.browser?.close().catch(() => undefined);
      this.browser = undefined;
      if (this.closing) throw new ServiceUnavailableException('Instagram session is shutting down');
      throw error instanceof AuthFailure ? error : new AuthFailure('browser_unavailable');
    }
  }

  private authenticate(context: BrowserContext, priority: 'metrics' | 'collection' = 'collection'): Promise<void> {
    return this.requestGate ? this.requestGate.run(priority, () => this.login(context), false) : this.login(context);
  }

  private async login(context: BrowserContext): Promise<void> {
    if (!this.options.email || !this.options.password) throw new AuthFailure('credentials_missing', undefined, true);
    this.state = 'authenticating';
    const started = Date.now();
    this.log.info({event:'login_started'},'login_started');
    // Preserve device cookies while removing the rejected login session.
    await context.clearCookies({ name: 'sessionid' });
    try {
      await this.runtime.login(context, { email: this.options.email, password: this.options.password },
        (page) => this.runtime.solve(page, this.options.audioUrl), async (page, stage) => {
          const state = await this.runtime.inspect(page);
          const hints = await page.evaluate(() => {
            const text = document.body?.innerText || '';
            return { tryLater: /try again later|tente novamente mais tarde/i.test(text),
              genericError: /something went wrong|algo deu errado|problem logging|problema.*entrar/i.test(text),
              invalidPassword: /incorrect|incorreta|incorrecta/i.test(text),
              verification: /confirm|confirme|verification|verifica|security code|código/i.test(text) };
          });
          this.log.warn({ event: 'instagram_login_diagnostic', stage, ...state, ...hints }, 'instagram_login_diagnostic');
        });
      this.log.info({event:'login_succeeded',durationMs:Date.now()-started},'login_succeeded');
    } catch (error) {
      if (this.closing) throw new ServiceUnavailableException('Instagram session is shutting down');
      throw error instanceof AuthFailure ? error : new AuthFailure('login_unavailable');
    }
  }

  private async accept(context: Pick<BrowserContext, 'storageState'>): Promise<void> {
    try {
      await this.writeJson(this.options.sessionFile, await context.storageState({ indexedDB: true }));
      // An in-flight collection may finish after the independent metrics request hit a limit.
      // Keep the account cooldown until its deadline in that case.
      if (this.failure.reason === 'instagram_rate_limited' && this.failure.nextRetryAt &&
        Date.parse(this.failure.nextRetryAt) > this.runtime.now()) {
        this.failure.sessionRejected = false;
        await this.writeJson(this.stateFile, this.failure);
        return;
      }
      await this.writeJson(this.stateFile, { ...emptyFailure(), rateLimitFailures: this.failure.rateLimitFailures });
    } catch { throw new AuthFailure('session_storage_failed', undefined, true); }
    this.failure = { ...emptyFailure(), rateLimitFailures: this.failure.rateLimitFailures };
    if (context === this.context && this.http) {
      await this.http.dispose(); this.http = undefined;
    }
    this.verifiedAt = this.runtime.now();
    this.state = 'authenticated';
  }

  private async rejectSession(startedAt: number): Promise<void> {
    // A delayed request using the previous cookies cannot invalidate a newer login.
    if (this.verifiedAt !== null && this.verifiedAt > startedAt) return;
    this.failure.sessionRejected = true;
    await this.writeJson(this.stateFile, this.failure);
    this.log.warn({ event: 'instagram_session_rejected', reason: 'session_expired',
      reauthenticationRequired: true }, 'instagram_session_rejected');
  }

  // Metrics have their own HTTP request context, so a long publication scan cannot hold up
  // the hourly reading. Authentication and cooldown still belong to the same account.
  async runMetricsApi<Result>(extract: (api: InstagramApi) => Promise<Result>): Promise<Result> {
    await this.loadFailure();
    this.assertAllowed();
    const startedAt = this.runtime.now();
    const storage = await this.savedStorage();
    const valid = storage?.cookies.some(cookie => cookie.name === 'sessionid' && cookie.value &&
      ['.instagram.com', 'instagram.com', 'www.instagram.com'].includes(cookie.domain) &&
      (cookie.expires === -1 || cookie.expires * 1000 > this.runtime.now()));
    if (!valid || this.failure.sessionRejected) return this.runApi(extract, 'metrics');
    const http = controlledHttp(await this.runtime.http(storage!, this.proxy), this.options.account ?? 'login_1', this.useTor ? 'tor' : 'direct', 'metrics');
    let expired = false;
    try {
      const api = this.api(http, 'metrics');
      const result = await extract(api);
      await this.accept(http);
      return result;
    } catch (error) {
      if (error instanceof SessionExpired) { await this.rejectSession(startedAt); expired = true; }
      else if (error instanceof AuthFailure) return this.fail(error);
      else if (error instanceof HttpException || error instanceof ContentUnavailable) throw error;
      else return this.fail(new AuthFailure('instagram_request_failed'));
    } finally { await http.dispose(); }
    if (expired) return this.runApi(extract, 'metrics');
    throw new ServiceUnavailableException('Instagram metrics request unavailable');
  }

  runApi<Result>(extract: (api: InstagramApi) => Promise<Result>, priority: 'metrics' | 'collection' = 'collection', batch = false,
    allowBrowser = true): Promise<Result> {
    return this.enqueue(async () => {
      await this.loadFailure();
      this.assertAllowed();
      try {
        let refreshed = false;
        for (let attempt = 0; attempt < 2; attempt++) {
          if (!this.http) {
            let storage = this.context && this.browser?.isConnected()
              ? await this.context.storageState() : await this.savedStorage();
            const valid = !this.failure.sessionRejected && storage?.cookies.some(cookie => cookie.name === 'sessionid' && cookie.value &&
              ['.instagram.com', 'instagram.com', 'www.instagram.com'].includes(cookie.domain) &&
              (cookie.expires === -1 || cookie.expires * 1000 > this.runtime.now()));
            if (!valid) {
              if (!allowBrowser) throw new ContentUnavailable('authenticated_session_required');
              const browser = await this.getContext();
              await this.authenticate(browser, priority);
              await this.accept(browser);
              storage = await browser.storageState();
              refreshed = true;
            }
            this.http = controlledHttp(await this.runtime.http(storage!, this.proxy), this.options.account ?? 'login_1', this.useTor ? 'tor' : 'direct');
          }
          const http = this.http;
          const startedAt = this.runtime.now();
          try {
            const api = this.api(http, priority, batch);
            // A publication owns one gate lease. Its comment/reply pages have no artificial delay.
            const result = batch && this.requestGate
              ? await this.requestGate.run(priority, () => extract(api)) : await extract(api);
            await this.accept(http);
            return result;
          } catch (error) {
            if (!(error instanceof SessionExpired)) throw error;
            await this.rejectSession(startedAt);
            await http.dispose(); this.http = undefined;
            if (!allowBrowser) throw new ContentUnavailable('authenticated_session_required');
            if (refreshed || attempt > 0) throw new AuthFailure('session_expired_after_login');
            const browser = await this.getContext();
            await this.authenticate(browser, priority);
            await this.accept(browser);
            refreshed = true;
          }
        }
        throw new AuthFailure('session_expired_after_login');
      } catch (error) {
        if (error instanceof AuthFailure) return this.fail(error);
        if (error instanceof HttpException || error instanceof ContentUnavailable) throw error;
        if (this.closing) throw new ServiceUnavailableException('Instagram session is shutting down');
        this.log.warn({ event: 'instagram_http_error', error: error instanceof Error
          ? error.message.split('\n')[0].replace(/https?:\/\/\S+/g, '[url]').slice(0, 180) : 'unknown' }, 'instagram_http_error');
        return this.fail(new AuthFailure('instagram_request_failed'));
      }
    }, '', batch && priority === 'collection' && allowBrowser ? 'publication' : priority);
  }

  run<T>(url: string, extract: (page: Page) => Promise<T>, observe?: (page: Page) => void,
    retainPage?: (result: T) => boolean, priority: 'metrics' | 'collection' = 'collection',
    owner = ''): Promise<T> {
    return this.enqueue(() => this.requestGate
      ? this.requestGate.run(priority, () => this.runBrowser(url, extract, observe, retainPage))
      : this.runBrowser(url, extract, observe, retainPage), owner, priority);
  }

  private async runBrowser<T>(url: string, extract: (page: Page) => Promise<T>, observe?: (page: Page) => void,
    retainPage?: (result: T) => boolean): Promise<T> {
    await this.loadFailure();
    this.assertAllowed();
    if (this.failure.reason === 'instagram_rate_limited')
      this.log.info({ event: 'instagram_retry_resumed', previousRetryAt: this.failure.nextRetryAt,
        browserKeptOpen: !!this.browser?.isConnected() }, 'instagram_retry_resumed');
    try {
      const context = await this.getContext();
      let loggedIn = false;
      if (!(await hasSession(context))) { await this.authenticate(context); loggedIn = true; }
      // At most one credential submission and one replay for each requested operation.
      for (let attempt = 0; attempt < 2; attempt++) {
        const saved = retainPage ? this.retainedPages.get(url) : undefined;
        const reused = !!saved && !saved.isClosed();
        const page = reused ? saved : await context.newPage();
        if (reused) page.removeAllListeners('response');
        else this.retainedPages.delete(url);
        let rateLimit: AuthFailure | undefined;
        bindPacing(page, () => this.pacer.wait(() => { this.assertAllowed(); if (rateLimit) throw rateLimit; }));
        page.on?.('response', response => {
          const u = new URL(response.url());
          if (u.hostname === 'www.instagram.com' && response.status() === 429)
            rateLimit = new AuthFailure('instagram_rate_limited', undefined, false, retryAfterMs(response.headers()['retry-after'], this.runtime.now()));
        });
        let retry = false;
        let keepPage = false;
        try {
          observe?.(page);
          await pace(page);
          let response = reused ? null : await page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.useTor ? 45_000 : 30_000 });
          if (!reused) await page.waitForLoadState('load', { timeout: 8000 }).catch(() => undefined);
          const state = await this.runtime.inspect(page);
          if (state.challenge) {
            await this.runtime.resolveChallenge(page, (p) => this.runtime.solve(p, this.options.audioUrl));
            await pace(page);
            response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
            const after = await this.runtime.inspect(page);
            if (after.challenge) throw new AuthFailure('challenge_not_cleared', after.challenge);
          }
          if (rateLimit) throw rateLimit;
          if (response?.status() === 429 || response?.status() === 403) throw new AuthFailure('instagram_rate_limited', undefined, false, retryAfterMs(response.headers?.()['retry-after'], this.runtime.now()));
          if ((await this.runtime.inspect(page)).login || response?.status() === 401 || !(await hasSession(context))) throw new SessionExpired();
          if (response?.status() === 404) {
            await this.accept(context);
            throw new NotFoundException('Instagram page unavailable');
          }
          if (!reused && !response?.ok()) throw new ServiceUnavailableException(`Instagram returned HTTP ${response?.status() ?? 'unknown'}`);
          const result = await extract(page);
          if (rateLimit) throw rateLimit;
          const after = await this.runtime.inspect(page);
          if (after.challenge) throw new AuthFailure('challenge_during_collection', after.challenge);
          if (after.login || !(await hasSession(context))) throw new SessionExpired();
          await this.accept(context);
          keepPage = !!retainPage?.(result);
          if (keepPage) this.retainedPages.set(url, page);
          return result;
        } catch (error) {
          if (!(error instanceof SessionExpired)) {
            if (retainPage && !page.isClosed() && (rateLimit ||
                error instanceof AuthFailure && error.code === 'instagram_rate_limited' ||
                !(error instanceof AuthFailure) && !(error instanceof HttpException))) {
              keepPage = true;
              this.retainedPages.set(url, page);
            }
            throw rateLimit ?? error;
          }
          if (loggedIn || attempt > 0) throw new AuthFailure('session_expired_after_login');
          retry = true;
        } finally {
          if (!keepPage) {
            this.retainedPages.delete(url);
            await page.close().catch(() => undefined);
          }
        }
        if (retry) { await this.authenticate(context); loggedIn = true; }
      }
      throw new AuthFailure('session_expired_after_login');
    } catch (error) {
      if (error instanceof AuthFailure) return this.fail(error);
      if (error instanceof HttpException || error instanceof ContentUnavailable) throw error;
      if (this.closing) throw new ServiceUnavailableException('Instagram session is shutting down');
      const detail = error instanceof Error ? error.message.split('\n')[0] : String(error);
      this.log.warn({ event: 'instagram_request_error', error: detail.slice(0, 180) },
        'instagram_request_error');
      return this.fail(new AuthFailure('instagram_request_failed'));
    }
  }

  async maintain(): Promise<void> {
    if (this.pending || this.closing) return;
    await this.loadFailure();
    if (this.failure.blocked || (this.failure.nextRetryAt && Date.parse(this.failure.nextRetryAt) > this.runtime.now())) return;
    if (!this.failure.failures && this.verifiedAt !== null && this.runtime.now() - this.verifiedAt < this.options.checkMs) return;
    // Actual API calls validate saved sessions. Idle maintenance need not open a page.
    if (!this.failure.failures && !this.validateOnMaintain) {
      const storage = await this.savedStorage();
      if (storage?.cookies.some(cookie => cookie.name === 'sessionid' && cookie.value &&
        ['.instagram.com', 'instagram.com', 'www.instagram.com'].includes(cookie.domain) &&
        (cookie.expires === -1 || cookie.expires * 1000 > this.runtime.now()))) return;
    }
    await this.run(`${INSTAGRAM_ORIGIN}/`, async () => undefined);
    this.validateOnMaintain = false;
  }

  async beginManualLogin() {
    await this.loadFailure();
    // Human recovery must not bypass an Instagram cooldown.
    this.requestGate?.check?.();
    if (this.failure.reason === 'instagram_rate_limited') this.assertAllowed();
    if (this.manualLogin?.state === 'queued' || this.manualLogin?.state === 'waiting') return this.status();
    if (this.closing) throw new ServiceUnavailableException('Instagram session is shutting down');
    const controller = new AbortController();
    this.manualAbort = controller;
    this.manualLogin = { state: 'queued', expiresAt: null, reason: null };
    void this.enqueue(async () => {
      this.requestGate?.check?.();
      const recover = async () => {
        const context = await this.getContext();
        this.manualLogin = { state: 'waiting', expiresAt: new Date(Date.now() + 600_000).toISOString(), reason: null };
        this.log.info({ event: 'manual_login_waiting' }, 'manual_login_waiting');
        const storage = await this.savedStorage();
        const user = storage?.cookies.find(cookie => cookie.name === 'ds_user_id')?.value;
        try { await this.runtime.manualLogin(context, controller.signal, 600_000, 1000, user); }
        catch (error) {
          // Do not leave a different account attached to this persistent profile.
          if (error instanceof AuthFailure && error.code === 'manual_login_wrong_account' && storage)
            await context.setStorageState(storage);
          throw error;
        }
        await this.accept(context);
      };
      if (this.requestGate) await this.requestGate.run('metrics', recover, false);
      else await recover();
      this.manualLogin = { state: 'completed', expiresAt: null, reason: null };
      this.log.info({ event: 'manual_login_completed' }, 'manual_login_completed');
    }, '', 'metrics').catch(async error => {
      if (error instanceof HttpException) {
        const body = error.getResponse();
        const reason = typeof body === 'object' && body && 'reason' in body &&
          typeof body.reason === 'string' && /^[a-z_]+$/.test(body.reason) ? body.reason : 'manual_login_deferred';
        this.manualLogin = { state: 'failed', expiresAt: null, reason };
        this.log.warn({ event: 'manual_login_deferred', reason }, 'manual_login_deferred');
        return;
      }
      const reason = error instanceof AuthFailure ? error.code : 'manual_login_unavailable';
      this.manualLogin = { state: 'failed', expiresAt: null, reason };
      // Stop automatic credential submissions until explicit recovery is requested.
      if (!this.closing) await this.fail(error instanceof AuthFailure && error.code === 'instagram_rate_limited'
        ? error : new AuthFailure(reason, 'verification', true)).catch(() => undefined);
    }).finally(() => { if (this.manualAbort === controller) this.manualAbort = undefined; });
    return this.status();
  }

  // Called after an actual limited request, with that login's gate closed to new work.
  // Preserve the successful cookie snapshot and all account cooldowns.
  async enableTorFallback(): Promise<boolean> {
    await this.loadFailure();
    if (!this.options.tor || this.useTor) return false;
    await this.writeJson(`${this.options.sessionFile}.transport.json`, {
      transport: 'tor', reason: 'instagram_rate_limited', activatedAt: new Date(this.runtime.now()).toISOString(),
    });
    this.useTor = true;
    await this.resetTransport();
    this.log.warn({ event: 'tor_fallback_activated', reason: 'instagram_rate_limited' }, 'tor_fallback_activated');
    return true;
  }

  async resetTransport() {
    await this.http?.dispose().catch(() => undefined);
    this.http = undefined;
    await this.browser?.close().catch(() => undefined);
    this.browser = undefined;
    this.context = undefined;
    this.retainedPages.clear();
  }

  async confirmTorRecovery(): Promise<void> {
    await this.loadFailure();
    if (!this.useTor || this.failure.blocked || this.failure.reason &&
      this.failure.reason !== 'instagram_rate_limited') return;
    this.failure = { ...emptyFailure(), rateLimitFailures: this.failure.rateLimitFailures };
    await this.writeJson(this.stateFile, this.failure);
    this.verifiedAt = this.runtime.now();
    this.state = 'authenticated';
    this.log.info({ event: 'tor_session_recovered', transport: 'tor' }, 'tor_session_recovered');
  }

  reload() {
    return this.enqueue(async () => {
      await this.loadFailure();
      // A manual reload must not bypass a platform cooldown.
      if (this.failure.reason === 'instagram_rate_limited') this.assertAllowed();
      await this.http?.dispose(); this.http = undefined;
      await this.browser?.close();
      this.browser = undefined; this.context = undefined;
      this.importSavedState = true;
      this.retainedPages.clear();
      await this.writeJson(this.stateFile, emptyFailure());
      this.failure = emptyFailure(); this.loaded = true;
      this.verifiedAt = null; this.state = 'uninitialized';
      this.validateOnMaintain = true;
      return this.status();
    });
  }

  async close(): Promise<void> {
    this.closing = true;
    this.manualAbort?.abort();
    await this.http?.dispose().catch(() => undefined);
    this.http = undefined;
    await this.browser?.close().catch(() => undefined);
    let timeout: NodeJS.Timeout | undefined;
    await Promise.race([this.tail, new Promise<void>(resolve => { timeout = setTimeout(resolve, 5000); })]);
    if (timeout) clearTimeout(timeout);
    this.state = 'closed';
  }
}
