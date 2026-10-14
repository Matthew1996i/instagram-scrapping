import type { APIRequestContext, APIResponse } from 'playwright';
import { authException } from './auth-errors';
import { positiveInteger } from './config';
import { retryAfterMs } from './collection-pacing';
import { logger } from './logging';
import { assertProfileActive } from './profile-work';
import { AsyncLocalStorage } from 'node:async_hooks';
import { HttpException } from '@nestjs/common';
import { responseRedirectPath } from './instagram-content';

type Scope = { account: string; transport: string; operation: string; priority?: 'metrics' | 'initial' | 'recovery' };
type Entry = { scope: Scope; run: () => Promise<APIResponse>; resolve: (value: APIResponse) => void; reject: (error: unknown) => void };
type Window = { at: number; count: number; nextAt: number };
class AdaptiveHttp {
  private readonly maximum = Math.min(20, positiveInteger(process.env.HTTP_MAX_CONCURRENCY, 20, 'HTTP_MAX_CONCURRENCY'));
  private readonly perMinute = positiveInteger(process.env.HTTP_REQUESTS_PER_MINUTE, 30, 'HTTP_REQUESTS_PER_MINUTE');
  private concurrency = Math.min(2, this.maximum);
  private active = 0;
  private successes = 0;
  private pending: Entry[] = [];
  private windows = new Map<string, Window>();
  private blocks = new Map<string, { until: number; failures: number }>();
  private timer?: NodeJS.Timeout;
  run(scope: Scope, run: () => Promise<APIResponse>): Promise<APIResponse> {
    const context = AsyncLocalStorage.snapshot();
    return new Promise((resolve, reject) => { this.pending.push({ scope,
      run: () => context(async () => { await assertProfileActive(); return run(); }), resolve, reject }); this.drain(); });
  }
  private key(scope: Scope) { return `${scope.account}:${scope.transport}:${scope.operation}`; }
  private drain() {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    let delay = 60_000;
    const rank = (scope: Scope) => scope.priority === 'metrics' ? 3 : scope.priority === 'initial' ? 2 : scope.priority ? 1 : 0;
    this.pending.sort((a, b) => rank(b.scope) - rank(a.scope));
    for (let index = 0; index < this.pending.length && this.active < this.concurrency;) {
      const item = this.pending[index], now = Date.now(), key = this.key(item.scope);
      const block = this.blocks.get(key);
      if (block && block.until > now) {
        this.pending.splice(index, 1);
        item.reject(authException('instagram_operation_paused', undefined, new Date(block.until).toISOString()));
        continue;
      }
      const account = `${item.scope.account}:${item.scope.transport}`;
      let window = this.windows.get(account);
      if (!window || now - window.at >= 60_000) {
        window = { at: now, count: 0, nextAt: window?.nextAt ?? 0 }; this.windows.set(account, window);
      }
      const allowance = item.scope.priority === 'metrics' ? this.perMinute
        : item.scope.priority ? Math.max(1, this.perMinute - 2) : Math.max(1, this.perMinute - 6);
      const wait = Math.max(0, window.nextAt - now, window.count >= allowance ? window.at + 60_000 - now : 0);
      if (wait) { delay = Math.min(delay, wait); index++; continue; }
      this.pending.splice(index, 1); this.active++; window.count++;
      window.nextAt = now + Math.ceil(60_000 / this.perMinute);
      void this.execute(item).finally(() => { this.active--; this.drain(); });
    }
    if (this.pending.length && this.active < this.concurrency)
      this.timer = setTimeout(() => { this.timer = undefined; this.drain(); }, Math.max(10, delay));
  }
  private resize(next: number, reason: string) {
    const previous = this.concurrency;
    this.concurrency = Math.max(1, Math.min(this.maximum, next)); this.successes = 0;
    if (previous !== this.concurrency) logger().info({ event: 'scraping_concurrency_changed',
      previous, concurrency: this.concurrency, maximum: this.maximum, reason }, 'scraping_concurrency_changed');
  }
  private async execute(item: Entry) {
    const started = Date.now();
    try {
      const response = await item.run(), status = response.status(), durationMs = Date.now() - started;
      let body: Record<string, unknown> | null = null;
      if (response.headers()['content-type']?.includes('json')) {
        try { body = JSON.parse((await response.text()).replace(/^for \(;;\);/, '')); } catch { /* Handled by the extractor. */ }
      }
      const limited = status === 429 || body?.message === 'feedback_required' || body?.spam === true;
      const errors = Array.isArray(body?.errors) ? body.errors.length : 0;
      if (limited) {
        const key = this.key(item.scope), failures = (this.blocks.get(key)?.failures ?? 0) + 1;
        const wait = Math.max(retryAfterMs(response.headers()['retry-after']), Math.min(30_000 * 2 ** Math.min(failures - 1, 5), 900_000));
        const until = Date.now() + wait;
        this.blocks.set(key, { until, failures });
        this.resize(Math.floor(this.concurrency / 2), 'rate_limit');
        logger().warn({ event: 'scraping_operation_blocked', ...item.scope,
          status, nextRetryAt: new Date(until).toISOString() }, 'scraping_operation_blocked');
      } else if (status >= 500 || durationMs > 8000) this.resize(Math.floor(this.concurrency / 2), 'slow_or_failed_request');
      else if (status === 200 && !errors && ++this.successes >= 20) this.resize(this.concurrency + 1, 'stable_responses');
      logger().info({ event: 'scraping_http_result', ...item.scope, status, durationMs, graphErrors: errors,
        redirectPath: responseRedirectPath(response.headers().location),
        concurrency: this.concurrency, activeRequests: this.active, queuedRequests: this.pending.length,
        requestsPerMinute: this.perMinute }, 'scraping_http_result');
      item.resolve(response);
    } catch (error) {
      const details = error instanceof HttpException ? error.getResponse() : null;
      if (details && typeof details === 'object' && 'reason' in details && details.reason === 'profile_removed') {
        item.reject(error); return;
      }
      this.resize(Math.floor(this.concurrency / 2), 'transport_error'); item.reject(error);
      logger().warn({ event: 'scraping_transport_error', ...item.scope }, 'scraping_transport_error');
    }
  }
}
export const adaptiveHttp = new AdaptiveHttp();

export function controlledHttp(context: APIRequestContext, account: string, transport: string,
  priority?: 'metrics' | 'initial' | 'recovery'): APIRequestContext {
  return new Proxy(context, { get(target, property) {
    const method = Reflect.get(target, property);
    if (property !== 'get' && property !== 'post') return typeof method === 'function' ? method.bind(target) : method;
    return (url: string, options?: Parameters<APIRequestContext['get']>[1]) => {
      const path = new URL(url).pathname, friendly = options?.headers?.['x-fb-friendly-name'];
      const hashes = options?.params as Record<string, string> | undefined;
      const operation = friendly === 'PolarisProfilePostsQuery' ? 'profile_posts'
        : friendly === 'PolarisProfilePageContentQuery' ? 'profile_metadata'
        : friendly === 'PolarisPostRootQuery' ? 'post_metadata'
        : hashes?.query_hash === '97b41c52301f77ce508f55e66d17620e' ? 'post_comments'
        : hashes?.query_hash === '51fdd02b67508306ad4484ff574a0b62' ? 'comment_replies'
        : path === '/' ? 'graphql_bootstrap' : path.startsWith('/api/') ? path : 'profile_identity';
      return adaptiveHttp.run({ account, transport, operation, priority }, () => method.call(target, url, options));
    };
  } });
}
