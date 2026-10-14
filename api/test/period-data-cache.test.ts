import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodDataCache } from '../src/period-data-cache';
test('a transient Mongo connection loss retries once and never becomes an unbounded loop', async () => {
  const store = { findOne: async () => null, replaceOne: async () => {} };
  const error = Object.assign(new Error('connection lost'), { name: 'PoolClearedOnNetworkError' });
  let attempts = 0;
  const result = await periodDataCache(store as never, 'network-recovery', async () => {
    if (++attempts === 1) throw error;
    return { analysis: { status: 'completed' } };
  });
  assert.equal(attempts, 2); assert.equal(result.analysis.status, 'completed');
  attempts = 0;
  await assert.rejects(periodDataCache(store as never, 'network-down', async () => { attempts++; throw error; }));
  assert.equal(attempts, 2);
});

test('period response cache deduplicates requests and survives application memory being lost', async () => {
  let saved: any, loads = 0, writes = 0;
  const store = { findOne: async () => saved, replaceOne: async (_filter: unknown, document: unknown) => { saved = document; writes++; } };
  const load = async () => { loads++; await new Promise(resolve => setImmediate(resolve)); return { analysis: { status: 'completed' }, total: 12 }; };
  const [first, second] = await Promise.all([
    periodDataCache(store as never, 'complete-period', load), periodDataCache(store as never, 'complete-period', load),
  ]);
  assert.strictEqual(first, second); assert.equal(loads, 1); assert.equal(writes, 1);
  assert.deepEqual(await periodDataCache(store as never, 'complete-period', async () => { throw new Error('Must use saved response'); }), first);
});

test('failed analysis or rejected requests never poison the response cache', async () => {
  let writes = 0;
  const store = { findOne: async () => null, replaceOne: async () => { writes++; } };
  await assert.rejects(periodDataCache(store as never, 'failed-period', async () => { throw new Error('Network'); }));
  await periodDataCache(store as never, 'failed-period', async () => ({ analysis: { status: 'failed' } }));
  assert.equal(writes, 0);
  const result = await periodDataCache(store as never, 'failed-period', async () => ({ analysis: { status: 'completed' } }));
  assert.equal(result.analysis.status, 'completed'); assert.equal(writes, 1);
});

test('stale and version 4 responses stay immediate while one refresh is pending', async () => {
  for (const version of [4, 5]) {
    const stale = { analysis: { status: 'completed' }, total: 3 };
    const updated = { analysis: { status: 'completed' }, total: 9 };
    let saved: any = { version, data: stale, cachedAt: '2020-01-01T00:00:00Z' };
    let loads = 0, finish!: (value: typeof updated) => void;
    const store = { findOne: async () => saved, replaceOne: async (_filter: unknown, data: unknown) => { saved = data; } };
    const load = () => { loads++; return new Promise<typeof updated>(resolve => { finish = resolve; }); };
    const key = `stale-period-${version}`;
    const first = await periodDataCache(store as never, key, load);
    const second = await periodDataCache(store as never, key, load);
    assert.strictEqual(first, stale); assert.strictEqual(second, stale); assert.equal(loads, 1);
    finish(updated);
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(await periodDataCache(store as never, key, load), updated);
    assert.equal(saved.version, 5); assert.equal(loads, 1);
  }
});

test('failed background refresh preserves completed data and backs off repeat requests', async () => {
  const data = { analysis: { status: 'completed' }, total: 7 };
  let loads = 0, writes = 0;
  const store = { findOne: async () => ({ version: 5, data, cachedAt: '2020-01-01T00:00:00Z' }),
    replaceOne: async () => { writes++; } };
  const load = async () => { loads++; throw new Error('Remote unavailable'); };
  assert.strictEqual(await periodDataCache(store as never, 'failed-background', load), data);
  await new Promise(resolve => setImmediate(resolve));
  assert.strictEqual(await periodDataCache(store as never, 'failed-background', load), data);
  assert.equal(loads, 1); assert.equal(writes, 0);
});

test('incomplete background analysis cannot overwrite a successful response', async () => {
  const data = { analysis: { status: 'completed' } };
  let loads = 0, writes = 0;
  const store = { findOne: async () => ({ version: 5, data, cachedAt: '2020-01-01T00:00:00Z' }),
    replaceOne: async () => { writes++; } };
  const load = async () => { loads++; return { analysis: { status: 'failed' } }; };
  assert.strictEqual(await periodDataCache(store as never, 'incomplete-background', load), data);
  await new Promise(resolve => setImmediate(resolve));
  assert.strictEqual(await periodDataCache(store as never, 'incomplete-background', load), data);
  assert.equal(loads, 1); assert.equal(writes, 0);
});

test('strict consumers wait for version 5 while compatible consumers can read version 4', async () => {
  const oldData = { analysis: { status: 'completed' }, total: 1 };
  const newData = { analysis: { status: 'completed' }, total: 2 };
  let saved: any = { version: 4, data: oldData, cachedAt: new Date().toISOString() };
  let loads = 0, finish!: (value: typeof newData) => void;
  const store = { findOne: async (filter: any) => filter.version.$in.includes(saved.version) ? saved : null,
    replaceOne: async (_filter: unknown, document: unknown) => { saved = document; } };
  const load = () => { loads++; return new Promise<typeof newData>(resolve => { finish = resolve; }); };
  const compatible = periodDataCache(store as never, 'strict-period', load);
  const strict = periodDataCache(store as never, 'strict-period', load, { minVersion: 5 });
  assert.strictEqual(await compatible, oldData); assert.equal(loads, 1);
  finish(newData);
  assert.strictEqual(await strict, newData); assert.equal(loads, 1);
});

test('partial topic failure preserves usable core with explicit incomplete storage and bounded retry', async () => {
  const partial = { analysis: { status: 'completed', topicsStatus: 'failed', sentiment: { positive: 8 } } };
  let saved: any, loads = 0;
  const store = { findOne: async () => saved,
    replaceOne: async (_filter: unknown, document: unknown) => { saved = document; } };
  const load = async () => { loads++; return partial; };
  assert.strictEqual(await periodDataCache(store as never, 'partial-topics', load), partial);
  assert.equal(saved.complete, false);
  assert.strictEqual(await periodDataCache(store as never, 'partial-topics', load), partial);
  assert.equal(loads, 1);
});
