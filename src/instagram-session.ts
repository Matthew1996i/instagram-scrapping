import { HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { chromium as playwrightChromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { chromium } from 'patchright';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { positiveInteger } from './config';
import { AuthFailure, authException, SessionExpired } from './auth-errors';
import { hasSession, INSTAGRAM_ORIGIN, loginWithPassword, pageAuthState, resolvePageChallenge } from './browser-auth';
import { solveLocalCaptcha } from './local-captcha';
import type { ChallengeKind } from './challenge';
import { logger } from './logging';
import { bindPacing, CollectionPacer, pace, retryAfterMs } from './collection-pacing';

export function sessionOptions(env: NodeJS.ProcessEnv = process.env) {
  return {
    sessionFile: resolve(env.SESSION_FILE || './data/instagram-auth.json'),
    email: env.EMAIL?.trim() || '', password: env.SENHA || '',
    headless: env.HEADLESS !== 'false',
    profileDir: resolve(env.AUTOMATION_PROFILE_DIR || './data/automation-profile'),
    audioUrl: env.CAPTCHA_AUDIO_URL || undefined,
    delayMs: positiveInteger(env.REQUEST_DELAY_MS, 10000, 'REQUEST_DELAY_MS'),
    rateLimitMs: positiveInteger(env.RATE_LIMIT_COOLDOWN_SECONDS, 3600, 'RATE_LIMIT_COOLDOWN_SECONDS') * 1000,
    retryMs: positiveInteger(env.LOGIN_RETRY_SECONDS, 60, 'LOGIN_RETRY_SECONDS') * 1000,
    maxFailures: positiveInteger(env.LOGIN_MAX_ATTEMPTS, 3, 'LOGIN_MAX_ATTEMPTS'),
    checkMs: positiveInteger(env.SESSION_CHECK_SECONDS, 900, 'SESSION_CHECK_SECONDS') * 1000,
  };
}

type Options = ReturnType<typeof sessionOptions>;
type FailureState = {
  failures: number; reason: string | null; blocked: boolean; nextRetryAt: string | null;
  challenge: { kind: ChallengeKind; detectedAt: string } | null;
};
const emptyFailure = (): FailureState => ({ failures: 0, reason: null, blocked: false, nextRetryAt: null, challenge: null });

const defaultRuntime = {
  launch: async (headless: boolean, profileDir: string): Promise<Browser> => {
    const context = await chromium.launchPersistentContext(profileDir, {
      headless, viewport: null, executablePath: playwrightChromium.executablePath(),
    });
    return context.browser() as unknown as Browser;
  },
  login: loginWithPassword,
  inspect: pageAuthState,
  resolveChallenge: resolvePageChallenge,
  solve: solveLocalCaptcha,
  now: () => Date.now(),
  sleep: (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
};

// Owns one browser and serializes all operations for this account, including session refresh.
export class InstagramSession {
  private browser?: Browser;
  private context?: BrowserContext;
  private tail: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private closing = false;
  private loaded = false;
  private failure = emptyFailure();
  private state: 'uninitialized' | 'authenticating' | 'authenticated' | 'cooldown' | 'blocked' | 'closed' = 'uninitialized';
  private readonly pacer: CollectionPacer;
  private verifiedAt: number | null = null;
  private readonly runtime: typeof defaultRuntime;
  private readonly stateFile: string;
  private readonly log = logger().child({component:'authentication'});

  constructor(private readonly options = sessionOptions(), runtime: Partial<typeof defaultRuntime> = {}) {
    this.runtime = { ...defaultRuntime, ...runtime };
    this.pacer = new CollectionPacer(options.delayMs, this.runtime.now, this.runtime.sleep);
    this.stateFile = `${options.sessionFile}.status.json`;
  }

  status() {
    return {
      filePresent: existsSync(this.options.sessionFile), file: this.options.sessionFile,
      state: this.state, credentialsConfigured: !!(this.options.email && this.options.password),
      captchaSolver: this.options.audioUrl ? 'local-audio' : 'checkbox-only',
      attempts: this.failure.failures, nextRetryAt: this.failure.nextRetryAt,
      lastError: this.failure.reason, challenge: this.failure.challenge,
      lastAuthenticatedAt: this.verifiedAt === null ? null : new Date(this.verifiedAt).toISOString(),
      requestIntervalMs: this.options.delayMs,
    };
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    this.pending++;
    const task = this.tail.then(async () => {
      if (this.closing) throw new ServiceUnavailableException('Instagram session is shutting down');
      return job();
    }).finally(() => { this.pending--; });
    this.tail = task.catch(() => undefined);
    return task;
  }

  private async writeJson(file: string, value: unknown): Promise<void> {
    await mkdir(dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
    await rename(temp, file);
  }

  private async loadFailure(): Promise<void> {
    if (this.loaded) return;
    try {
      const data = JSON.parse(await readFile(this.stateFile, 'utf8')) as FailureState;
      if (!Number.isSafeInteger(data.failures) || data.failures < 0 || typeof data.blocked !== 'boolean' ||
          !(data.reason === null || (typeof data.reason === 'string' && /^[a-z_]{1,80}$/.test(data.reason))) ||
          !(data.nextRetryAt === null || (typeof data.nextRetryAt === 'string' && Number.isFinite(Date.parse(data.nextRetryAt)))) ||
          !(data.challenge === null || (['captcha', 'verification'].includes(data.challenge.kind) &&
            Number.isFinite(Date.parse(data.challenge.detectedAt))))) throw new Error('invalid state');
      this.failure = data;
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
    if (this.failure.blocked || (this.failure.nextRetryAt && Date.parse(this.failure.nextRetryAt) > this.runtime.now())) {
      throw authException(this.failure.reason || 'login_cooldown', this.failure.challenge?.kind, this.failure.nextRetryAt);
    }
  }

  private async fail(error: AuthFailure): Promise<never> {
    const failures = this.failure.failures + 1;
    const blocked = error.permanent || failures >= this.options.maxFailures;
    this.log.warn({event:'authentication_failed',reason:error.code,attempts:failures,blocked},'authentication_failed');
    const rateLimited = error.code === 'instagram_rate_limited';
    const delay = Math.max(error.retryAfterMs, Math.min((rateLimited ? this.options.rateLimitMs : this.options.retryMs) * 2 ** (failures - 1), rateLimited ? 86_400_000 : 3_600_000));
    this.failure = {
      failures, reason: error.code, blocked,
      nextRetryAt: blocked ? null : new Date(this.runtime.now() + delay).toISOString(),
      challenge: error.challenge ? { kind: error.challenge, detectedAt: new Date(this.runtime.now()).toISOString() } : null,
    };
    this.state = blocked ? 'blocked' : 'cooldown';
    // Keep failed authentication attempts out of the successful session snapshot.
    await this.writeJson(this.stateFile, this.failure).catch(() => {
      this.failure.blocked = true;
      this.failure.nextRetryAt = null;
      this.failure.reason = 'auth_state_write_failed';
      this.state = 'blocked';
    });
    throw authException(this.failure.reason!, error.challenge, this.failure.nextRetryAt);
  }

  private async getContext(): Promise<BrowserContext> {
    if (this.context && this.browser?.isConnected()) return this.context;
    this.context = undefined;
    try {
      this.browser = await this.runtime.launch(this.options.headless, this.options.profileDir);
      let storageState: Awaited<ReturnType<BrowserContext['storageState']>> | undefined;
      try {
        storageState = JSON.parse(await readFile(this.options.sessionFile, 'utf8'));
      } catch (error) {
        if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw new AuthFailure('session_file_unreadable', undefined, true);
        }
      }
      this.context = this.browser.contexts?.()[0];
      if (this.context) {
        if (storageState && !(await hasSession(this.context))) await this.context.setStorageState(storageState);
      } else {
        this.context = await this.browser.newContext({ storageState, locale: 'en-US' });
      }
      this.context.setDefaultTimeout(15_000);
      return this.context;
    } catch (error) {
      await this.browser?.close().catch(() => undefined);
      this.browser = undefined;
      throw error instanceof AuthFailure ? error : new AuthFailure('browser_unavailable');
    }
  }

  private async authenticate(context: BrowserContext): Promise<void> {
    if (!this.options.email || !this.options.password) throw new AuthFailure('credentials_missing', undefined, true);
    this.state = 'authenticating';
    const started = Date.now();
    this.log.info({event:'login_started'},'login_started');
    // Preserve device cookies while removing the rejected login session.
    await context.clearCookies({ name: 'sessionid' });
    try {
      await this.runtime.login(context, { email: this.options.email, password: this.options.password },
        (page) => this.runtime.solve(page, this.options.audioUrl));
      this.log.info({event:'login_succeeded',durationMs:Date.now()-started},'login_succeeded');
    } catch (error) {
      throw error instanceof AuthFailure ? error : new AuthFailure('login_unavailable');
    }
  }

  private async accept(context: BrowserContext): Promise<void> {
    try {
      await this.writeJson(this.options.sessionFile, await context.storageState());
      await this.writeJson(this.stateFile, emptyFailure());
    } catch { throw new AuthFailure('session_storage_failed', undefined, true); }
    this.failure = emptyFailure();
    this.verifiedAt = this.runtime.now();
    this.state = 'authenticated';
  }

  run<T>(url: string, extract: (page: Page) => Promise<T>, observe?: (page: Page) => void): Promise<T> {
    return this.enqueue(async () => {
      await this.loadFailure();
      this.assertAllowed();
      try {
        const context = await this.getContext();
        let loggedIn = false;
        if (!(await hasSession(context))) { await this.authenticate(context); loggedIn = true; }
        // At most one credential submission and one replay for each requested operation.
        for (let attempt = 0; attempt < 2; attempt++) {
          const page = await context.newPage();
          let rateLimit: AuthFailure | undefined;
          bindPacing(page, () => this.pacer.wait(() => { this.assertAllowed(); if (rateLimit) throw rateLimit; }));
          page.on?.('response', response => {
            const u = new URL(response.url());
            if (u.hostname === 'www.instagram.com' && response.status() === 429)
              rateLimit = new AuthFailure('instagram_rate_limited', undefined, false, retryAfterMs(response.headers()['retry-after'], this.runtime.now()));
          });
          let retry = false;
          try {
            observe?.(page);
            await pace(page);
            let response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
            await page.waitForLoadState('load', { timeout: 8000 }).catch(() => undefined);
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
            if (!response?.ok()) throw new ServiceUnavailableException(`Instagram returned HTTP ${response?.status() ?? 'unknown'}`);
            const result = await extract(page);
            if (rateLimit) throw rateLimit;
            const after = await this.runtime.inspect(page);
            if (after.challenge) throw new AuthFailure('challenge_during_collection', after.challenge);
            if (after.login || !(await hasSession(context))) throw new SessionExpired();
            await this.accept(context);
            return result;
          } catch (error) {
            if (!(error instanceof SessionExpired)) throw error;
            if (loggedIn || attempt > 0) throw new AuthFailure('session_expired_after_login');
            retry = true;
          } finally { await page.close().catch(() => undefined); }
          if (retry) { await this.authenticate(context); loggedIn = true; }
        }
        throw new AuthFailure('session_expired_after_login');
      } catch (error) {
        if (error instanceof AuthFailure) return this.fail(error);
        if (error instanceof HttpException) throw error;
        return this.fail(new AuthFailure('instagram_request_failed'));
      }
    });
  }

  async maintain(): Promise<void> {
    if (this.pending || this.closing) return;
    await this.loadFailure();
    if (this.failure.blocked || (this.failure.nextRetryAt && Date.parse(this.failure.nextRetryAt) > this.runtime.now())) return;
    if (!this.failure.failures && this.verifiedAt !== null && this.runtime.now() - this.verifiedAt < this.options.checkMs) return;
    await this.run(`${INSTAGRAM_ORIGIN}/`, async () => undefined);
  }

  reload() {
    return this.enqueue(async () => {
      await this.loadFailure();
      // A manual reload must not bypass a platform cooldown.
      if (this.failure.reason === 'instagram_rate_limited') this.assertAllowed();
      await this.browser?.close();
      this.browser = undefined; this.context = undefined;
      await this.writeJson(this.stateFile, emptyFailure());
      this.failure = emptyFailure(); this.loaded = true;
      this.verifiedAt = null; this.state = 'uninitialized';
      return this.status();
    });
  }

  async close(): Promise<void> {
    this.closing = true;
    await this.browser?.close().catch(() => undefined);
    await this.tail;
    this.state = 'closed';
  }
}
