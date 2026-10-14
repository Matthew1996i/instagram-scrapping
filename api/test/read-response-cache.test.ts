import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReadResponseCache, type ReadCacheStore } from '../src/read-response-cache';

const settled = () => new Promise(resolve => setImmediate(resolve));

test('read cache deduplicates cold requests and isolates source instances', async () => {
  let loads = 0;
  const cache = new ReadResponseCache();
  const load = async () => { loads++; await settled(); return { total: 2 }; };
  const [first, second] = await Promise.all([cache.read('profiles', load), cache.read('profiles', load)]);
  assert.strictEqual(first, second); assert.equal(loads, 1);
  assert.strictEqual(await cache.read('profiles', load), first); assert.equal(loads, 1);
  const otherSource = new ReadResponseCache();
  assert.deepEqual(await otherSource.read('profiles', async () => ({ total: 8 })), { total: 8 });
});

test('read cache returns stale data without waiting for a deduplicated refresh', async () => {
  let clock = 0, loads = 0, finish!: (value: number) => void;
  const cache = new ReadResponseCache(100, 2, () => clock);
  assert.equal(await cache.read('metadata:alice', async () => 1), 1);
  clock = 101;
  const load = () => { loads++; return new Promise<number>(resolve => { finish = resolve; }); };
  assert.equal(await cache.read('metadata:alice', load), 1);
  assert.equal(await cache.read('metadata:alice', load), 1);
  assert.equal(loads, 1);
  finish(2); await settled();
  assert.equal(await cache.read('metadata:alice', load), 2);
});

test('failed refreshes retain data, back off, and recover; cold failures retry', async () => {
  let clock = 0, loads = 0;
  const cache = new ReadResponseCache(100, 2, () => clock);
  const failing = async () => { loads++; throw new Error('Disconnected'); };
  await assert.rejects(cache.read('cold', failing));
  assert.equal(await cache.read('cold', async () => 1), 1);
  clock = 101;
  assert.equal(await cache.read('cold', failing), 1); await settled();
  assert.equal(await cache.read('cold', failing), 1); assert.equal(loads, 2);
  clock = 202;
  assert.equal(await cache.read('cold', async () => 2), 1); await settled();
  assert.equal(await cache.read('cold', failing), 2);
});

test('read cache bounds retained response count', async () => {
  const cache = new ReadResponseCache(1000, 2);
  await cache.read('first', async () => 1);
  await cache.read('second', async () => 2);
  await cache.read('third', async () => 3);
  assert.equal(await cache.read('first', async () => 4), 4);
});

test('local persisted responses survive restart and stale restoration refreshes without blocking', async () => {
  let clock = 0, saved: unknown, finish!: (value: number) => void;
  const storage = (() => ({ findOne: async () => saved ?? null,
    replaceOne: async (_filter: unknown, document: unknown) => { saved = document; } })) as unknown as ReadCacheStore;
  await new ReadResponseCache(100, 2, () => clock, storage).read('metadata:alice', async () => 7);
  const restarted = new ReadResponseCache(100, 2, () => clock, storage);
  assert.equal(await restarted.read('metadata:alice', async () => { throw new Error('Must restore'); }), 7);
  clock = 101;
  const secondRestart = new ReadResponseCache(100, 2, () => clock, storage);
  assert.equal(await secondRestart.read('metadata:alice', () => new Promise<number>(resolve => { finish = resolve; })), 7);
  finish(8); await settled();
  assert.equal(await secondRestart.read('metadata:alice', async () => 9), 8);
});

test('unavailable local storage does not block successful source reads', async () => {
  const storage = (() => ({ findOne: async () => { throw new Error('Disconnected'); },
    replaceOne: async () => { throw new Error('Disconnected'); } })) as unknown as ReadCacheStore;
  const cache = new ReadResponseCache(100, 2, Date.now, storage);
  assert.equal(await cache.read('profiles', async () => 3), 3);
  assert.equal(await cache.read('profiles', async () => 4), 3);
});
