import { ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Db } from 'mongodb';

type Lease = { _id: string; token: string; expiresAt: Date };
export type ProfileLifecycleLease = { assertOwned: () => Promise<void> };
const leaseMs = 30_000, heartbeatMs = 10_000, acquisitionMs = 5_000, operationMs = 1_000;
const unavailable = () => new ServiceUnavailableException('Profile is being updated. Please retry shortly.');

/** Protect short database lifecycle changes only; never run scraping or external requests here. */
export const withProfileLifecycleLock = async <T>(db: Db, username: string, run: (lease: ProfileLifecycleLease) => Promise<T>): Promise<T> => {
  const locks = db.collection<Lease>('profile_lifecycle_locks');
  const token = randomUUID(), deadline = performance.now() + acquisitionMs;
  let expiresAt = new Date(0);
  while (performance.now() < deadline) {
    const now = new Date(), remaining = Math.max(1, Math.ceil(deadline - performance.now()));
    expiresAt = new Date(now.getTime() + leaseMs);
    try {
      const acquired = await locks.findOneAndUpdate({ _id: username,
        $or: [{ expiresAt: { $lte: now } }, { expiresAt: { $exists: false } }] },
      { $set: { token, expiresAt } }, { upsert: true, returnDocument: 'after',
        maxTimeMS: Math.min(operationMs, remaining), timeoutMS: Math.min(operationMs, remaining) });
      if (acquired?.token === token) break;
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
    }
    const waitMs = Math.min(50, deadline - performance.now());
    if (waitMs > 0) await delay(waitMs);
  }
  if (performance.now() >= deadline) {
    await locks.deleteOne({ _id: username, token }, { maxTimeMS: operationMs, timeoutMS: operationMs }).catch(() => undefined);
    throw unavailable();
  }

  let lost = false, heartbeat: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (heartbeat || lost) return;
    const now = new Date(), nextExpiry = new Date(now.getTime() + leaseMs);
    heartbeat = locks.updateOne({ _id: username, token, expiresAt: { $gt: now } },
      { $set: { expiresAt: nextExpiry } }, { maxTimeMS: operationMs, timeoutMS: operationMs })
      .then(result => { if (result.matchedCount === 1) expiresAt = nextExpiry; else lost = true; })
      .catch(() => { lost = true; }).finally(() => { heartbeat = undefined; });
  }, heartbeatMs);
  timer.unref();
  const assertOwned = async () => {
    if (lost) throw unavailable();
    try {
      const owned = await locks.findOne({ _id: username, token, expiresAt: { $gt: new Date() } },
        { projection: { expiresAt: 1 }, maxTimeMS: operationMs, timeoutMS: operationMs });
      if (!owned || owned.expiresAt.getTime() <= Date.now()) throw unavailable();
    } catch {
      lost = true;
      throw unavailable();
    }
  };
  try {
    const result = await run({ assertOwned });
    clearInterval(timer);
    await heartbeat;
    if (lost || expiresAt.getTime() <= Date.now()) throw unavailable();
    return result;
  } finally {
    clearInterval(timer);
    await heartbeat;
    await locks.deleteOne({ _id: username, token }, { maxTimeMS: operationMs, timeoutMS: operationMs }).catch(() => undefined);
  }
};
