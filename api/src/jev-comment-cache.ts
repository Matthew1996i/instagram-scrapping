import { createHash } from 'node:crypto';
import type { Collection, Document } from 'mongodb';
import { logger } from './logging';

export type CommentClassification = { id: string; createdAt: string; pricing: string; booking: string; contact: string;
  sentiment: 'positive' | 'neutral' | 'negative' | 'unclear'; topic?: string; sentimentVersion?: number; feedback?: string; purpose?: string };
const memory = new Map<string, CommentClassification>();
const pending = new Map<string, Promise<CommentClassification>>();
let running = 0;
const waiting: Array<() => void> = [];
/** One shared limit applies even when several periods are requested concurrently. */
export async function providerSlot<Result>(load: () => Promise<Result>): Promise<Result> {
  if (running >= 2) await new Promise<void>(resolve => waiting.push(resolve));
  else running++;
  try { return await load(); } finally {
    const next = waiting.shift();
    if (next) next(); else running--;
  }
}

type Missing = { comment: Document; key: string; resolve: (value: CommentClassification) => void; reject: (reason: unknown) => void };
export async function classifiedComments(comments: Document[], scope: string,
  classify: (batch: Document[], cached: Map<string, CommentClassification>, save: (results: CommentClassification[]) => Promise<void>) => Promise<CommentClassification[]>, store?: Collection<Document>,
  options: { requireTopic?: boolean; reviewNegative?: boolean } = {}) {
  const keyFor = (comment: Document, context: string) => `comment:${createHash('sha256').update('context-v1').update(context)
    .update(process.env.JEV_MODEL || 'jev-latest').update(JSON.stringify(comment)).digest('hex')}`;
  const keys = comments.map(comment => keyFor(comment, scope));
  const needed = keys.filter(key => !memory.has(key) && !pending.has(key));
  if (store && needed.length) {
    const saved = await store.find({ _id: { $in: needed } } as any, { projection: { classification: 1 } }).toArray();
    for (const row of saved) memory.set(String(row._id), row.classification as CommentClassification);
  }
  // Upgrade the durable core/topic caches in place instead of paying to classify
  // comments again when switching from the old two-stage implementation.
  if (options.requireTopic) {
    const legacyKeys = comments.map(comment => keyFor(comment, `topics-v1:${scope}`));
    const incomplete = keys.map((key, index) => ({ key, index })).filter(({ key }) => memory.has(key) && !memory.get(key)?.topic);
    if (store && incomplete.length) {
      const rows = await store.find({ _id: { $in: incomplete.map(({ index }) => legacyKeys[index]) } } as any,
        { projection: { classification: 1 } }).toArray();
      for (const row of rows) memory.set(String(row._id), row.classification as CommentClassification);
    }
    const upgrades: Array<{ key: string; classification: CommentClassification }> = [];
    for (const { key, index } of incomplete) {
      const topic = memory.get(legacyKeys[index])?.topic;
      if (topic) { const classification = { ...memory.get(key)!, topic }; memory.set(key, classification); upgrades.push({ key, classification }); }
    }
    if (store && upgrades.length) await store.bulkWrite(upgrades.map(({ key, classification }) => ({ replaceOne: {
      filter: { _id: key } as any, replacement: { _id: key, classification, analyzedAt: new Date().toISOString() } as any, upsert: true,
    } })));
  }
  const cached = new Map<string, CommentClassification>();
  comments.forEach((comment, index) => {
    const classification = memory.get(keys[index]);
    if (options.reviewNegative && classification && classification.sentimentVersion !== 4) { memory.delete(keys[index]); return; }
    if (classification) cached.set(String(comment._id), classification);
    if (options.requireTopic && classification && !classification.topic) memory.delete(keys[index]);
  });
  const missing: Missing[] = [];
  comments.forEach((comment, index) => {
    const key = keys[index];
    if (memory.has(key) || pending.has(key)) return;
    const item = { comment, key } as Missing;
    pending.set(key, new Promise<CommentClassification>((resolve, reject) => { item.resolve = resolve; item.reject = reject; }));
    missing.push(item);
  });
  logger().info({ event: 'comment_classification_cache', stage: scope.startsWith('topics-v1:') ? 'topics' : 'core',
    total: comments.length, missing: missing.length, reused: comments.length - missing.length }, 'comment_classification_cache');
  const outcome = Promise.allSettled(keys.map(key => memory.get(key) ?? pending.get(key)!));
  if (missing.length) {
    const remaining = new Map(missing.map(item => [String(item.comment._id), item]));
    const save = async (results: CommentClassification[]) => {
      const entries = results.map(classification => ({ classification, item: remaining.get(classification.id) })).filter(entry => entry.item);
      if (store && entries.length) await store.bulkWrite(entries.map(({ classification, item }) => ({ replaceOne: {
        filter: { _id: item!.key } as any,
        replacement: { _id: item!.key, classification, analyzedAt: new Date().toISOString() } as any, upsert: true,
      } })));
      for (const { classification, item } of entries) {
        memory.set(item!.key, classification); item!.resolve(classification); remaining.delete(classification.id);
      }
    };
    try {
      const results = await classify(missing.map(item => item.comment), cached, save);
      await save(results);
      if (remaining.size) throw new Error('Incomplete comment classifications');
    } catch (error) { remaining.forEach(item => item.reject(error)); }
    finally { missing.forEach(item => pending.delete(item.key)); }
  }
  const settled = await outcome;
  while (memory.size > 5000) memory.delete(memory.keys().next().value!);
  const rejected = settled.find(result => result.status === 'rejected');
  if (rejected?.status === 'rejected') throw rejected.reason;
  return settled.map(result => (result as PromiseFulfilledResult<CommentClassification>).value);
}
