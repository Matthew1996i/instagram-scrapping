import { logger } from './logging';
import { createHash } from 'node:crypto';
import type { Collection } from 'mongodb';

type Entry = { data: unknown; refreshedAt: number; retryAfter: number };
type SavedRead = { _id: string; version: number; data: unknown; refreshedAt: number };
export type ReadCacheStore = () => Collection<SavedRead>;

/** One instance per reader service keeps responses isolated between database sources. */
export class ReadResponseCache {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<unknown>>();
  private readonly restoring = new Map<string, Promise<void>>();
  private readonly source = /^[a-f0-9]{16}$/.test(process.env.API_CACHE_SCOPE || '') ? process.env.API_CACHE_SCOPE!
    : createHash('sha256').update(process.env.API_MONGODB_URI || process.env.MONGODB_URI || '').digest('hex').slice(0, 16);
  constructor(private readonly freshFor = 60000, private readonly capacity = 100,
    private readonly now = Date.now, private readonly storage?: ReadCacheStore) {}

  async read<Result>(key: string, load: () => Promise<Result>): Promise<Result> {
    if (!this.entries.has(key) && this.storage) await this.restore(key);
    const cached = this.entries.get(key);
    if (cached && this.now() - cached.refreshedAt < this.freshFor) return cached.data as Result;
    if (!this.pending.has(key) && (!cached || this.now() >= cached.retryAfter)) {
      const request = Promise.resolve().then(async () => {
        const started = this.now();
        try {
          const data = await load();
          const entry = { data, refreshedAt: this.now(), retryAfter: 0 };
          this.remember(key, entry);
          if (this.storage) {
            await this.storage().replaceOne({ _id: this.id(key) }, { version: 1,
              data, refreshedAt: entry.refreshedAt }, { upsert: true }).catch(() => {
              logger().warn({ event: 'read_cache_persist_failed' }, 'read_cache_persist_failed');
            });
          }
          logger().info({ event: 'read_cache_refresh', kind: key.split(':')[0],
            background: !!cached, durationMs: this.now() - started }, 'read_cache_refresh');
          return data;
        } catch (error) {
          if (cached) cached.retryAfter = this.now() + this.freshFor;
          logger().warn({ event: 'read_cache_refresh_failed', kind: key.split(':')[0],
            durationMs: this.now() - started }, 'read_cache_refresh_failed');
          throw error;
        } finally { this.pending.delete(key); }
      });
      this.pending.set(key, request);
      void request.catch(() => undefined);
    }
    return cached ? cached.data as Result : this.pending.get(key)! as Promise<Result>;
  }

  private id(key: string) { return `${this.source}:${key}`; }

  private remember(key: string, entry: Entry) {
    if (!this.entries.has(key) && this.entries.size >= this.capacity)
      this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, entry);
  }

  private restore(key: string) {
    if (!this.restoring.has(key)) {
      const request = Promise.resolve().then(async () => {
        try {
          const saved = await this.storage!().findOne({ _id: this.id(key), version: 1 }, { maxTimeMS: 2000 });
          if (saved) this.remember(key, { data: saved.data, refreshedAt: saved.refreshedAt, retryAfter: 0 });
        } catch {
          logger().warn({ event: 'read_cache_restore_failed' }, 'read_cache_restore_failed');
        } finally { this.restoring.delete(key); }
      });
      this.restoring.set(key, request);
    }
    return this.restoring.get(key)!;
  }
}
