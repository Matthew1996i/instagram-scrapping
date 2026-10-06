import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { AuthFailure } from '../src/auth-errors';
import { LoginRequestGate } from '../src/login-request-gate';

const integration = { skip: !process.env.TEST_REDIS_HOST };
const reason = (expected: string) => (error: any) => error.getResponse?.().reason === expected;
async function fixture(t: TestContext, interval = 5, cooldown = 100) {
  const redis = new Redis({ host: process.env.TEST_REDIS_HOST, port: 6379,
    maxRetriesPerRequest: 0, retryStrategy: () => null });
  redis.on('error', () => undefined);
  const identity = `test-login-gate-${randomUUID()}`;
  const hash = createHash('sha256').update(identity).digest('hex');
  const key = `instagram:login:{${hash}}:requests`;
  const metricsKey = `instagram:login:{${hash}}:metrics`;
  const gate = new LoginRequestGate(redis, identity, interval, cooldown);
  const second = new LoginRequestGate(redis, identity, interval, cooldown);
  await gate.initialize();
  t.after(async () => { gate.close(); second.close(); await redis.del(key, metricsKey); redis.disconnect(); });
  return { redis, gate, second, key, metricsKey };
}

test('Redis failure never falls back to an uncoordinated request', async () => {
  const store = { eval: async () => { throw new Error('unavailable'); } };
  const gate = new LoginRequestGate(store as any, 'test');
  let sent = false;
  await assert.rejects(gate.run('metrics', async () => { sent = true; }),
    reason('instagram_request_coordination_unavailable'));
  assert.equal(sent, false);
});

test('an actual 429 rotates once after persisting cooldown; denied tasks never rotate or replay', integration, async t => {
  const { gate, second } = await fixture(t, 5, 5000);
  let rotations = 0, requests = 0;
  gate.setOnRateLimited(async () => {
    rotations++;
    assert.equal((await second.status()).state, 'cooldown');
    throw new Error('Tor unavailable');
  });
  const operation = async () => { requests++; throw new AuthFailure('instagram_rate_limited'); };
  await assert.rejects(gate.run('metrics', operation), reason('instagram_rate_limited'));
  await assert.rejects(gate.run('metrics', operation), reason('instagram_rate_limited'));
  assert.equal(rotations, 1);
  assert.equal(requests, 1);
  assert.equal((await second.status()).state, 'cooldown');
});

test('only a fresh successful browser metric after the last 429 can confirm recovery', integration, async t => {
  const { gate, redis, key } = await fixture(t, 5, 5000);
  const oldMetric = new Date(Date.now() - 1000).toISOString();
  await assert.rejects(gate.run('metrics', async () => { throw new AuthFailure('instagram_rate_limited'); }));
  assert.equal(await gate.confirmBrowserRecovery(oldMetric), false);
  assert.equal((await gate.status()).state, 'cooldown');
  await new Promise(resolve => setTimeout(resolve, 10));
  const freshMetric = new Date().toISOString();
  await redis.hset(key, 'leaseUntil', Date.now() + 1000);
  assert.equal(await gate.confirmBrowserRecovery(freshMetric), false);
  await redis.hset(key, 'leaseUntil', 0);
  assert.equal(await gate.confirmBrowserRecovery(freshMetric), true);
  assert.equal((await gate.status()).state, 'ready');
});

test('independent workers serialize requests and share the minimum interval', integration, async t => {
  const { gate, second } = await fixture(t, 30);
  let active = 0, maximum = 0;
  const starts: number[] = [];
  const request = async () => {
    active++; maximum = Math.max(maximum, active); starts.push(Date.now());
    await new Promise(resolve => setTimeout(resolve, 10)); active--;
  };
  await Promise.all([gate.run('collection', request), second.run('collection', request)]);
  assert.equal(maximum, 1);
  assert.ok(starts[1] - starts[0] >= 35);
});

test('429 pauses every worker and honors Retry-After across restart', integration, async t => {
  const { gate, second, redis, key } = await fixture(t);
  await assert.rejects(gate.run('metrics', async () => { throw new AuthFailure('instagram_rate_limited', undefined, false, 5000); }),
    reason('instagram_rate_limited'));
  const before = await second.status();
  assert.ok(Date.parse(before.nextRetryAt!) - Date.now() > 4500);
  let requests = 0;
  await second.initialize(0, 0);
  await assert.rejects(second.run('collection', async () => { requests++; }), reason('instagram_rate_limited'));
  await assert.rejects(second.run('metrics', async () => { requests++; }), reason('instagram_rate_limited'));
  assert.equal(requests, 0);
  assert.equal((await second.status()).nextRetryAt, before.nextRetryAt);
  assert.equal(await redis.hget(key, 'failures'), '1');
});

test('after cooldown only a metrics probe can reopen collection', integration, async t => {
  const { gate, second, redis, key } = await fixture(t);
  await assert.rejects(gate.run('collection', async () => { throw new AuthFailure('instagram_rate_limited'); }));
  await redis.hset(key, 'pausedUntil', 0, 'nextAt', 0);
  await assert.rejects(second.run('collection', async () => assert.fail('no collection probe')), reason('instagram_metrics_pending'));
  let release!: () => void, started!: () => void;
  const startedPromise = new Promise<void>(resolve => { started = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  const probe = gate.run('metrics', async () => { started(); await held; });
  await startedPromise;
  let secondStarted = false;
  const another = second.run('metrics', async () => { secondStarted = true; });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(secondStarted, false);
  release(); await Promise.all([probe, another]);
  assert.equal((await gate.status()).state, 'ready');
  await gate.run('collection', async () => undefined);
});

test('repeated restrictions increase both cooldown and request spacing', integration, async t => {
  const { gate, redis, key } = await fixture(t, 5, 1000);
  const reject = () => gate.run('metrics', async () => { throw new AuthFailure('instagram_rate_limited'); });
  await assert.rejects(reject());
  assert.equal((await gate.status()).requestIntervalMs, 10);
  await redis.hset(key, 'pausedUntil', 0, 'nextAt', 0);
  await assert.rejects(reject());
  const status = await gate.status();
  assert.equal(status.requestIntervalMs, 20);
  assert.ok(Date.parse(status.nextRetryAt!) - Date.now() > 1800);
  assert.equal(status.failures, 2);
});

test('waiting metrics take precedence over a collection request', integration, async t => {
  const { gate, second, redis, key, metricsKey } = await fixture(t);
  await redis.hset(key, 'nextAt', Date.now() + 100);
  const metrics = second.run('metrics', async () => 'measured');
  for (let i = 0; i < 50 && !await redis.zcard(metricsKey); i++) await new Promise(resolve => setTimeout(resolve, 2));
  assert.equal(await redis.zcard(metricsKey), 1);
  await assert.rejects(gate.run('collection', async () => assert.fail()), reason('instagram_metrics_pending'));
  assert.equal(await metrics, 'measured');
  assert.equal(await redis.zcard(metricsKey), 0);
});

test('expired waiters and crashed-worker leases do not stall collection forever', integration, async t => {
  const { gate, redis, key, metricsKey } = await fixture(t);
  await redis.zadd(metricsKey, Date.now() - 1, 'dead-worker');
  await redis.hset(key, 'lease', 'dead-worker', 'leaseUntil', Date.now() - 1);
  assert.equal(await gate.run('collection', async () => 'ok'), 'ok');
});

test('a failed probe or successful login does not claim metrics recovered', integration, async t => {
  const { gate, redis, key } = await fixture(t);
  await redis.hset(key, 'recovering', 1);
  await gate.run('metrics', async () => undefined, false);
  assert.equal((await gate.status()).state, 'recovering');
  await assert.rejects(gate.run('metrics', async () => { throw new Error('network'); }), /network/);
  assert.equal((await gate.status()).state, 'cooldown');
  assert.equal((await gate.status()).failures, 0);
});

test('legacy cooldown imports once without shortening a persisted restriction', integration, async t => {
  const { redis, gate, key } = await fixture(t);
  await redis.hdel(key, 'initialized');
  const until = Date.now() + 100000;
  await gate.initialize(until, 4);
  await gate.initialize(0, 0);
  const status = await gate.status();
  assert.equal(Date.parse(status.nextRetryAt!), until);
  assert.equal(status.failures, 4);
});

test('stale lease owner cannot clear another worker restriction', integration, async t => {
  const { gate, redis, key } = await fixture(t);
  await assert.rejects(gate.run('metrics', async () => {
    await redis.hset(key, 'lease', 'new-owner', 'leaseUntil', Date.now()+60000,
      'recovering', 1, 'pausedUntil', Date.now()+100000);
  }), reason('instagram_request_coordination_lost'));
  assert.equal((await gate.status()).state, 'cooldown');
  assert.equal(await redis.hget(key, 'lease'), 'new-owner');
});

test('different login identities are isolated', integration, async t => {
  const first = await fixture(t), other = await fixture(t);
  await assert.rejects(first.gate.run('metrics', async () => { throw new AuthFailure('instagram_rate_limited'); }));
  assert.equal(await other.gate.run('collection', async () => 'ok'), 'ok');
});

test('hourly budget reserves capacity for metrics and resets after its window', integration, async t => {
  const { gate, second, redis, key } = await fixture(t);
  await redis.hset(key, 'windowStarted', Date.now(), 'requests', 114);
  await assert.rejects(gate.run('collection', async () => assert.fail()), reason('instagram_request_budget_exhausted'));
  assert.equal(await second.run('metrics', async () => 'metric'), 'metric');
  await redis.hset(key, 'requests', 120, 'nextAt', 0);
  await assert.rejects(gate.run('metrics', async () => assert.fail()), reason('instagram_request_budget_exhausted'));
  await redis.hset(key, 'windowStarted', Date.now()-3600001);
  await gate.run('collection', async () => undefined);
  assert.equal(await redis.hget(key, 'requests'), '1');
});

test('sustained successful responses gradually reduce the interval', integration, async t => {
  const { gate, redis, key } = await fixture(t, 5);
  await redis.hset(key, 'interval', 40, 'successes', 9);
  await gate.run('metrics', async () => undefined);
  assert.equal((await gate.status()).requestIntervalMs, 20);
});

test('nested browser authentication does not deadlock or reacquire the lease', integration, async t => {
  const { gate, redis, key } = await fixture(t);
  assert.equal(await gate.run('collection', () => gate.run('collection', async () => 'logged in', false)), 'logged in');
  assert.equal(await redis.hget(key, 'requests'), '1');
});
