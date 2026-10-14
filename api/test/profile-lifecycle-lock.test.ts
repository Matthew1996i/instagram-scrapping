import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ServiceUnavailableException } from '@nestjs/common';
import type { Db } from 'mongodb';
import { withProfileLifecycleLock } from '../src/profile-lifecycle-lock';

type Lease = { _id: string; token: string; expiresAt: Date };
type Filter = { _id: string; token?: string; expiresAt?: { $gt: Date }; $or?: [{ expiresAt: { $lte: Date } }, unknown] };
type Options = { maxTimeMS: number; timeoutMS: number; upsert?: boolean; returnDocument?: string };
const settled = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(finish => { resolve = finish; });
  return { promise, resolve };
};

class FakeLocks {
  readonly leases = new Map<string, Lease>();
  readonly options: Options[] = [];
  attempts = 0;
  readonly db = { collection: (name: string) => {
    assert.equal(name, 'profile_lifecycle_locks'); return this;
  } } as unknown as Db;

  async findOneAndUpdate(filter: Filter, update: { $set: Omit<Lease, '_id'> }, options: Options) {
    this.options.push(options); this.attempts++;
    const existing = this.leases.get(filter._id);
    if (existing && existing.expiresAt > filter.$or![0].expiresAt.$lte)
      throw Object.assign(new Error('Duplicate key'), { code: 11000 });
    const lease = { _id: filter._id, ...update.$set };
    this.leases.set(filter._id, lease); return lease;
  }

  async updateOne(filter: Filter, update: { $set: { expiresAt: Date } }, options: Options) {
    this.options.push(options);
    const existing = this.leases.get(filter._id);
    if (!existing || existing.token !== filter.token || existing.expiresAt <= filter.expiresAt!.$gt)
      return { matchedCount: 0 };
    this.leases.set(filter._id, { ...existing, ...update.$set }); return { matchedCount: 1 };
  }

  async findOne(filter: Filter, options: Options) {
    this.options.push(options);
    const existing = this.leases.get(filter._id);
    return existing && existing.token === filter.token && existing.expiresAt > filter.expiresAt!.$gt ? existing : null;
  }

  async deleteOne(filter: Filter, options: Options) {
    this.options.push(options);
    if (this.leases.get(filter._id)?.token === filter.token) this.leases.delete(filter._id);
    return { deletedCount: 1 };
  }
}

test('same profile lifecycle callbacks serialize and every database operation is bounded', async () => {
  const locks = new FakeLocks(), release = deferred();
  const order: string[] = [];
  const first = withProfileLifecycleLock(locks.db, 'alice', async () => {
    order.push('first starts'); await release.promise; order.push('first ends'); return 1;
  });
  await settled();
  const second = withProfileLifecycleLock(locks.db, 'alice', async () => { order.push('second'); return 2; });
  await settled(); assert.deepEqual(order, ['first starts']);
  release.resolve(); assert.deepEqual(await Promise.all([first, second]), [1, 2]);
  assert.deepEqual(order, ['first starts', 'first ends', 'second']);
  assert.equal(locks.leases.size, 0); assert.ok(locks.attempts >= 3);
  assert.ok(locks.options.every(options => options.maxTimeMS > 0 && options.maxTimeMS <= 1000 && options.timeoutMS <= 1000));
});

test('different profile callbacks can run concurrently', async () => {
  const locks = new FakeLocks(), release = deferred();
  let running = 0;
  const run = async () => { running++; await release.promise; };
  const operations = [withProfileLifecycleLock(locks.db, 'alice', run), withProfileLifecycleLock(locks.db, 'bob', run)];
  await settled(); assert.equal(running, 2);
  release.resolve(); await Promise.all(operations); assert.equal(locks.leases.size, 0);
});

test('callback failure releases its lease and preserves the original error', async () => {
  const locks = new FakeLocks(), failure = new Error('Save failed');
  await assert.rejects(withProfileLifecycleLock(locks.db, 'alice', async () => { throw failure; }), error => error === failure);
  assert.equal(locks.leases.size, 0);
  assert.equal(await withProfileLifecycleLock(locks.db, 'alice', async () => 3), 3);
});

test('expired leases can be acquired and release never deletes a replacement owner', async () => {
  const locks = new FakeLocks();
  locks.leases.set('alice', { _id: 'alice', token: 'expired', expiresAt: new Date(0) });
  const failure = new Error('Callback failed after another owner acquired');
  await assert.rejects(withProfileLifecycleLock(locks.db, 'alice', async () => {
    assert.notEqual(locks.leases.get('alice')?.token, 'expired');
    locks.leases.set('alice', { _id: 'alice', token: 'replacement', expiresAt: new Date(Date.now() + 30_000) });
    throw failure;
  }), error => error === failure);
  assert.equal(locks.leases.get('alice')?.token, 'replacement');
});

test('heartbeat renews the lease during a longer callback', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1000 });
  const locks = new FakeLocks(), release = deferred();
  const operation = withProfileLifecycleLock(locks.db, 'alice', async () => { await release.promise; return 7; });
  await settled(); assert.equal(locks.leases.get('alice')?.expiresAt.getTime(), 31_000);
  context.mock.timers.tick(10_000); await settled();
  assert.equal(locks.leases.get('alice')?.expiresAt.getTime(), 41_000);
  release.resolve(); assert.equal(await operation, 7); assert.equal(locks.leases.size, 0);
});

test('lost heartbeat ownership fails closed and leaves the other owner intact', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1000 });
  const locks = new FakeLocks(), release = deferred();
  const operation = withProfileLifecycleLock(locks.db, 'alice', async () => { await release.promise; });
  await settled();
  locks.leases.set('alice', { _id: 'alice', token: 'replacement', expiresAt: new Date(80_000) });
  context.mock.timers.tick(10_000); await settled();
  const rejected = assert.rejects(operation, ServiceUnavailableException);
  release.resolve(); await rejected;
  assert.equal(locks.leases.get('alice')?.token, 'replacement');
});

test('explicit ownership assertion checks token, expiration and fails closed after ownership loss', async () => {
  const locks = new FakeLocks();
  await assert.rejects(withProfileLifecycleLock(locks.db, 'alice', async lease => {
    await lease.assertOwned();
    locks.leases.set('alice', { _id: 'alice', token: 'replacement', expiresAt: new Date(Date.now() + 30_000) });
    await assert.rejects(lease.assertOwned(), ServiceUnavailableException);
    const replacement = locks.leases.get('alice')!;
    locks.leases.delete('alice');
    await assert.rejects(lease.assertOwned(), ServiceUnavailableException);
    locks.leases.set('alice', replacement);
  }), ServiceUnavailableException);
  assert.equal(locks.leases.get('alice')?.token, 'replacement');
});

test('explicit ownership assertion rejects expired lease and database failure', async () => {
  const locks = new FakeLocks();
  await assert.rejects(withProfileLifecycleLock(locks.db, 'alice', async lease => {
    locks.leases.get('alice')!.expiresAt = new Date(0);
    await lease.assertOwned();
  }), ServiceUnavailableException);
  locks.findOne = async () => { throw new Error('Database unavailable'); };
  await assert.rejects(withProfileLifecycleLock(locks.db, 'alice', async lease => {
    await lease.assertOwned();
  }), ServiceUnavailableException);
  assert.equal(locks.leases.size, 0);
});

test('contention times out with 503 without executing callback or deleting the owner', async () => {
  const locks = new FakeLocks();
  locks.leases.set('alice', { _id: 'alice', token: 'other', expiresAt: new Date(Date.now() + 30_000) });
  let called = false;
  await assert.rejects(withProfileLifecycleLock(locks.db, 'alice', async () => { called = true; }), error =>
    error instanceof ServiceUnavailableException && error.getStatus() === 503);
  assert.equal(called, false); assert.equal(locks.leases.get('alice')?.token, 'other');
  assert.ok(locks.attempts > 1);
});
