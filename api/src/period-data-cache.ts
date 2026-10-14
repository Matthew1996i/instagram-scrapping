import type { Collection, Document } from 'mongodb';
import { logger } from './logging';

const pending = new Map<string, Promise<unknown>>();
type SavedPeriod = Document & { _id: string; version: number; data: unknown; cachedAt: string };
const reads = new Map<string, Promise<SavedPeriod | null>>();
const retryAfter = new Map<string, number>();
const freshFor = 5 * 60000;
const retryDelay = 60000;

const usable = (data: unknown) => !!data && typeof data === 'object' && 'analysis' in data &&
  !!data.analysis && typeof data.analysis === 'object' && 'status' in data.analysis && data.analysis.status === 'completed';
const completed = (data: unknown) => usable(data) && (data as { analysis: { topicsStatus?: string } }).analysis.topicsStatus !== 'failed';
const retryableRead = new Set(['MongoServerSelectionError', 'MongoNetworkError', 'MongoNetworkTimeoutError', 'PoolClearedOnNetworkError']);
async function loadPeriod<Result>(load: () => Promise<Result>): Promise<Result> {
  try { return await load(); } catch (error) {
    if (!(error instanceof Error) || !retryableRead.has(error.name)) throw error;
    logger().warn({ event: 'period_read_retry', reason: error.name }, 'period_read_retry');
    await new Promise(resolve => setTimeout(resolve, 500));
    return load();
  }
}

/** Derived response cache lives in the local writer database, never the production reader. */
export const periodDataCache = async <Result>(store: Collection<Document>, id: string, load: () => Promise<Result>,
  options: { minVersion?: 4 | 5 } = {}): Promise<Result> => {
  const key = `${store.namespace ?? 'period'}:${id}`, started = Date.now();
  const minVersion = options.minVersion ?? 4, readKey = `${key}:minimum:${minVersion}`;
  const responses = store as unknown as Collection<SavedPeriod>;
  // Lookup and refresh have separate flights: a reader never joins a slow refresh
  // before it has had the opportunity to serve the last completed response.
  if (!reads.has(readKey)) {
    const read = responses.findOne({ _id: id, version: { $in: minVersion === 5 ? [5] : [4, 5] } }, { maxTimeMS: 2000 });
    reads.set(readKey, read);
    void read.finally(() => reads.delete(readKey)).catch(() => undefined);
  }
  const saved = await reads.get(readKey)!;
  const cached = saved?.data && usable(saved.data);
  const fresh = cached && saved.version === 5 && Date.now() - Date.parse(saved.cachedAt) < (completed(saved.data) ? freshFor : retryDelay);
  logger().debug({ event: 'period_cache_read', status: fresh ? 'fresh' : cached ? 'stale' : 'miss',
    durationMs: Date.now() - started }, 'period_cache_read');
  if (fresh) return saved.data as Result;
  if (!pending.has(key) && (!cached || Date.now() >= (retryAfter.get(key) ?? 0))) {
    const refresh = Promise.resolve().then(async () => {
      const refreshStarted = Date.now();
      try {
        const data = await loadPeriod(load);
        const loadedMs = Date.now() - refreshStarted;
        if (usable(data)) {
          await responses.replaceOne({ _id: id },
            { _id: id, version: 5, data, complete: completed(data), cachedAt: new Date().toISOString() }, { upsert: true });
        }
        if (completed(data)) retryAfter.delete(key); else deferRetry(key);
        logger().info({ event: 'period_cache_refresh', status: completed(data) ? 'completed' : 'incomplete',
          background: !!cached, loadedMs, durationMs: Date.now() - refreshStarted }, 'period_cache_refresh');
        return data;
      } catch (error) {
        deferRetry(key);
        logger().warn({ event: 'period_cache_refresh_failed', durationMs: Date.now() - refreshStarted }, 'period_cache_refresh_failed');
        throw error;
      } finally { pending.delete(key); }
    });
    pending.set(key, refresh);
    // A rejected background refresh must neither break stale readers nor become unhandled.
    void refresh.catch(() => undefined);
  }
  if (cached) return saved.data as Result;
  return pending.get(key)! as Promise<Result>;
};

const deferRetry = (key: string) => {
  if (retryAfter.size >= 100) retryAfter.delete(retryAfter.keys().next().value!);
  retryAfter.set(key, Date.now() + retryDelay);
};
