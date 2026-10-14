import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { HttpException } from '@nestjs/common';
import Redis from 'ioredis';
import { AuthFailure, authException } from './auth-errors';
import { logger } from './logging';
import { positiveInteger } from './config';

export interface RequestGate {
  check?(): void;
  yieldToMetrics?(): Promise<void>;
  run<T>(priority: 'metrics' | 'collection', operation: () => Promise<T>, confirmsRecovery?: boolean,
    verifiedOperation?: string): Promise<T>;
}

// All admission/state transitions are atomic and use the Redis clock. The keys have no TTL:
// restarting a worker must not erase a platform restriction. Only waiters/leases expire.
const TRANSITION = `
local tm = redis.call('TIME')
local now = tonumber(tm[1])*1000 + math.floor(tonumber(tm[2])/1000)
local op, token, priority = ARGV[1], ARGV[2], ARGV[3]
local base, cooldown = tonumber(ARGV[4]), tonumber(ARGV[5])
local budget = tonumber(ARGV[8])
local function num(field) return tonumber(redis.call('HGET', KEYS[1], field) or '0') end
local function state() return {now, num('pausedUntil'), num('nextAt'), num('failures'), num('recovering'), math.max(base,num('interval')), redis.call('HGET',KEYS[1],'lastOperation') or '', redis.call('HGET',KEYS[1],'lastVariables') or '{}'} end
if op == 'init' then
  if redis.call('HSETNX',KEYS[1],'initialized',1) == 1 then
    local untilAt, failures = tonumber(ARGV[6]), tonumber(ARGV[7])
    redis.call('HSET',KEYS[1],'pausedUntil',untilAt,'failures',failures,'recovering',untilAt>0 and 1 or 0,'interval',base)
  end
  return state()
end
if op == 'status' then return state() end
if op == 'metrics-waiting' then
  redis.call('ZREMRANGEBYSCORE',KEYS[2],'-inf',now)
  return {redis.call('ZCARD',KEYS[2])}
end
if op == 'browser-verified' or op == 'transport-verified' then
  local lastOperation = redis.call('HGET',KEYS[1],'lastOperation') or ''
  if op == 'transport-verified' and lastOperation ~= '' and lastOperation ~= ARGV[9] then return {0} end
  local capturedAt = tonumber(ARGV[6])
  -- Only fresh evidence collected after the last restriction can release it.
  -- A concurrent operation/newer restriction must never be overwritten.
  if num('leaseUntil') > now or capturedAt <= num('lastBlock') or capturedAt > now or now-capturedAt > 300000 then return {0} end
  redis.call('HSET',KEYS[1],'pausedUntil',0,'recovering',0,'nextAt',math.max(num('nextAt'),now+math.max(base,num('interval'))))
  return {1}
end
if op == 'acquire' then
  redis.call('ZREMRANGEBYSCORE',KEYS[2],'-inf',now)
  if priority == 'metrics' then redis.call('ZADD',KEYS[2],now+60000,token) end
  if num('pausedUntil') > now then return {'paused',num('pausedUntil')} end
  if num('leaseUntil') > now then return {'wait',math.min(1000,num('leaseUntil')-now)} end
  if priority ~= 'metrics' and (num('recovering') == 1 or redis.call('ZCARD',KEYS[2]) > 0) then
    return {'deferred',now+5000}
  end
  if num('nextAt') > now then return {'wait',math.min(1000,num('nextAt')-now)} end
  if now-num('windowStarted') >= 3600000 then
    redis.call('HSET',KEYS[1],'windowStarted',now,'requests',0)
  end
  local allowance = priority == 'metrics' and budget or math.max(1,budget-6)
  if num('requests') >= allowance then return {'budget',num('windowStarted')+3600000} end
  redis.call('HINCRBY',KEYS[1],'requests',1)
  redis.call('ZREM',KEYS[2],token)
  redis.call('HSET',KEYS[1],'lease',token,'leaseUntil',now+60000)
  return {'granted',num('recovering')}
end
if op == 'cancel' then redis.call('ZREM',KEYS[2],token); return {1} end
if redis.call('HGET',KEYS[1],'lease') ~= token then return {0} end
if op == 'renew' then
  redis.call('HSET',KEYS[1],'leaseUntil',now+60000)
  return {1}
end
local interval = math.max(base,num('interval'))
if op == 'limited' then
  redis.call('HSET',KEYS[1],'lastOperation',ARGV[9],'lastVariables',ARGV[10])
  local failures = num('failures')+1
  local delay = math.max(tonumber(ARGV[6]),math.min(cooldown*2^math.min(failures-1,10),86400000))
  interval = math.min(base*8,interval*2)
  redis.call('HSET',KEYS[1],'pausedUntil',now+delay,'failures',failures,'recovering',1,'successes',0,'lastBlock',now)
elseif op == 'success' then
  if priority == 'metrics' then redis.call('HSET',KEYS[1],'recovering',0,'pausedUntil',0) end
  local successes = num('successes')+1
  if successes >= 10 then interval = math.max(base,math.floor(interval/2)); successes=0 end
  redis.call('HSET',KEYS[1],'successes',successes)
  if priority == 'metrics' and now-num('lastBlock') >= 86400000 then redis.call('HSET',KEYS[1],'failures',0) end
else
  -- A failed probe is not evidence of recovery, and must not start a tight retry loop.
  if num('recovering') == 1 then redis.call('HSET',KEYS[1],'pausedUntil',now+60000) end
end
redis.call('HSET',KEYS[1],'interval',interval,'nextAt',now+interval,'leaseUntil',0)
redis.call('HDEL',KEYS[1],'lease')
return state()
`;

type Store = Pick<Redis, 'eval'>;
export class LoginRequestGate implements RequestGate {
  private closed = false;
  private onRateLimited?: () => Promise<void>;
  setOnRateLimited(callback: () => Promise<void>) { this.onRateLimited = callback; }
  private readonly active = new AsyncLocalStorage<{ lost: boolean }>();
  private readonly keys: [string, string];
  constructor(private readonly store: Store, identity: string,
    private readonly intervalMs = 10_000, private readonly cooldownMs = 3 * 3600_000,
    private readonly sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
    private readonly requestsPerHour = 120) {
    const hash = createHash('sha256').update(identity).digest('hex');
    this.keys = [`instagram:login:{${hash}}:requests`, `instagram:login:{${hash}}:metrics`];
  }
  private async transition(op: string, token = '', priority = '', extra = 0, failures = 0, operation = '', variables = '{}') {
    try {
      return await this.store.eval(TRANSITION, 2, ...this.keys, op, token, priority,
        this.intervalMs, this.cooldownMs, extra, failures, this.requestsPerHour, operation, variables) as Array<string | number>;
    } catch {
      // No local fallback: a Redis outage must never remove the shared limit.
      throw authException('instagram_request_coordination_unavailable', undefined, new Date(Date.now() + 60_000).toISOString());
    }
  }
  async initialize(pausedUntil = 0, failures = 0) {
    await this.transition('init', '', '', pausedUntil, failures);
  }
  async status() {
    const result = await this.transition('status');
    const [now, pausedUntil, , failures, recovering, interval] = result.slice(0, 6).map(Number);
    return { state: pausedUntil > now ? 'cooldown' : recovering ? 'recovering' : 'ready',
      nextRetryAt: pausedUntil > now ? new Date(pausedUntil).toISOString() : null,
      lastError: pausedUntil > now || recovering ? 'instagram_rate_limited' : null,
      failures, requestIntervalMs: interval, lastOperation: String(result[6] ?? ''), lastVariables: String(result[7] ?? '{}') };
  }
  async confirmBrowserRecovery(capturedAt: string) {
    const at = Date.parse(capturedAt);
    if (!Number.isFinite(at)) return false;
    const result = await this.transition('browser-verified', '', '', at);
    const confirmed = Number(result[0]) === 1;
    if (confirmed) logger().info({ event: 'instagram_browser_recovery_confirmed', capturedAt }, 'instagram_browser_recovery_confirmed');
    return confirmed;
  }
  async confirmTransportRecovery(startedAt: string, operation = 'profile_metadata') {
    const at = Date.parse(startedAt);
    if (!Number.isFinite(at)) return false;
    const result = await this.transition('transport-verified', '', '', at, 0, operation);
    const confirmed = Number(result[0]) === 1;
    if (confirmed) logger().info({ event: 'instagram_tor_recovery_confirmed', startedAt },
      'instagram_tor_recovery_confirmed');
    return confirmed;
  }
  check() {
    if (this.closed || this.active.getStore()?.lost) throw authException('instagram_request_coordination_lost');
  }
  async yieldToMetrics() {
    if (!this.active.getStore()) return;
    if (Number((await this.transition('metrics-waiting'))[0]) > 0)
      throw authException('instagram_metrics_pending', undefined, new Date(Date.now() + 5000).toISOString());
  }
  async run<T>(priority: 'metrics' | 'collection', operation: () => Promise<T>, confirmsRecovery = priority === 'metrics',
    verifiedOperation?: string): Promise<T> {
    this.check();
    if (this.active.getStore()) return operation();
    const token = randomUUID();
    let recovering = false;
    try {
      for (;;) {
        if (this.closed) throw authException('instagram_request_coordination_closed');
        const [state, value] = await this.transition('acquire', token, priority);
        if (state === 'granted') { recovering = Number(value) === 1; break; }
        if (state === 'paused' || state === 'deferred' || state === 'budget') throw authException(
          state === 'paused' ? 'instagram_rate_limited' : state === 'budget' ? 'instagram_request_budget_exhausted' : 'instagram_metrics_pending', undefined,
          new Date(Number(value)).toISOString());
        await this.sleep(Number(value));
      }
      const lease = { lost: false };
      const heartbeat = setInterval(() => {
        void this.transition('renew', token).then(result => { if (Number(result[0]) !== 1) lease.lost = true; })
          .catch(() => { lease.lost = true; });
      }, 15_000);
      heartbeat.unref();
      try {
        const result = await this.active.run(lease, operation);
        if (lease.lost) throw authException('instagram_request_coordination_lost');
        const blockedOperation = recovering ? (await this.status()).lastOperation : '';
        const verified = confirmsRecovery && (!recovering || Boolean(verifiedOperation) &&
          (!blockedOperation || blockedOperation === verifiedOperation));
        const finished = await this.transition('success', token, verified ? priority : 'collection');
        if (finished.length === 1) throw authException('instagram_request_coordination_lost');
        if (recovering && verified) logger().info({ event: 'instagram_login_recovered',
          component: 'login-requests' }, 'instagram_login_recovered');
        return result;
      } catch (error) {
        const body = error instanceof HttpException ? error.getResponse() : null;
        const rateLimited = error instanceof AuthFailure && error.code === 'instagram_rate_limited' ||
          body && typeof body === 'object' && 'reason' in body && body.reason === 'instagram_rate_limited';
        const retryMs = error instanceof AuthFailure ? error.retryAfterMs :
          body && typeof body === 'object' && 'nextRetryAt' in body && typeof body.nextRetryAt === 'string'
            ? Math.max(0, Date.parse(body.nextRetryAt) - Date.now()) : 0;
        const state = await this.transition(rateLimited ? 'limited' : 'error', token, priority,
          Number.isFinite(retryMs) ? retryMs : 0, 0, error instanceof AuthFailure ? error.operation ?? '' : '',
          error instanceof AuthFailure ? JSON.stringify(error.variables ?? {}) : '{}');
        if (rateLimited) {
          const nextRetryAt = Number(state[1]) > 0 ? new Date(Number(state[1])).toISOString() : null;
          logger().warn({ event: 'instagram_login_paused', component: 'login-requests',
            nextRetryAt, failures: Number(state[3]), intervalMs: Number(state[5]) }, 'instagram_login_paused');
          // The deadline is durable before touching the network route. Requests refused
          // by acquire() never rotate, and failed rotation never clears the cooldown.
          if (state.length > 1) await this.onRateLimited?.().catch(() => {
            logger().warn({ event: 'instagram_route_reset_failed' }, 'instagram_route_reset_failed');
          });
          throw authException('instagram_rate_limited', undefined, nextRetryAt);
        }
        throw error;
      } finally { clearInterval(heartbeat); }
    } finally { await this.transition('cancel', token).catch(() => undefined); }
  }
  close() { this.closed = true; }
}

export async function createLoginRequestGate(sessionFile: string, email: string, env = process.env) {
  // All profile sessions use the same configured login. Its stable credential identity
  // survives reauthentication; cookie-only installs use the Instagram user ID.
  const storage = await readFile(sessionFile, 'utf8').then(JSON.parse).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const userId = storage?.cookies?.find((cookie: { name: string; domain: string }) =>
    cookie.name === 'ds_user_id' && ['.instagram.com', 'instagram.com', 'www.instagram.com'].includes(cookie.domain))?.value;
  const identity = email.trim().toLowerCase() || userId;
  if (!identity) throw new Error('A login identity is required for shared Instagram pacing');
  const redis = new Redis({ host: env.REDIS_HOST || '127.0.0.1',
    port: positiveInteger(env.REDIS_PORT, 6379, 'REDIS_PORT'), lazyConnect: true,
    maxRetriesPerRequest: 1, connectTimeout: 5000, commandTimeout: 5000, enableOfflineQueue: false });
  redis.on('error', () => undefined);
  try {
    await redis.connect();
    const gate = new LoginRequestGate(redis, identity,
      positiveInteger(env.HTTP_REQUEST_DELAY_MS, 10_000, 'HTTP_REQUEST_DELAY_MS'),
      positiveInteger(env.RATE_LIMIT_COOLDOWN_SECONDS, 10800, 'RATE_LIMIT_COOLDOWN_SECONDS') * 1000,
      undefined, positiveInteger(env.LOGIN_REQUESTS_PER_HOUR, 120, 'LOGIN_REQUESTS_PER_HOUR'));
    let pausedUntil = 0, failures = 0;
    const files = await readdir(dirname(sessionFile));
    for (const file of files.filter(file => file.startsWith(basename(sessionFile)) && file.endsWith('.status.json'))) {
      const state = JSON.parse(await readFile(join(dirname(sessionFile), file), 'utf8'));
      if (state.reason !== 'instagram_rate_limited') continue;
      const until = Date.parse(state.nextRetryAt);
      if (Number.isFinite(until)) pausedUntil = Math.max(pausedUntil, until);
      if (Number.isSafeInteger(state.rateLimitFailures)) failures = Math.max(failures, state.rateLimitFailures);
    }
    await gate.initialize(pausedUntil, failures);
    return { gate, close: () => { gate.close(); redis.disconnect(); } };
  } catch (error) { redis.disconnect(); throw error; }
}
