import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoQueueService } from '../src/queue.mongo.service';

function project(document: any, projection: Record<string, unknown>) {
  const result: any = {};
  for (const key of Object.keys(projection)) {
    const parts = key.split('.');
    let source = document, target = result;
    for (const part of parts.slice(0, -1)) {
      if (source?.[part] === undefined) { source = undefined; break; }
      source = source[part];
      target = target[part] ??= {};
    }
    const last = parts.at(-1)!;
    if (source?.[last] !== undefined) target[last] = source[last];
  }
  return result;
}

test('queue planning excludes captured payloads while retaining scheduling decisions', async () => {
  const heavy = 'x'.repeat(1_000_000);
  const posts = [
    { shortcode: 'finished', type: 'post', media: { imageUrl: 'image', metrics: { commentCount: 2 }, raw: heavy },
      preview: { metrics: { commentCount: 2 }, raw: heavy },
      coverage: { comments: { status: 'complete', collected: 2 }, replies: { status: 'complete' } },
      collectionFinalizedAt: '2026-10-01T00:00:00Z', publishedSnapshot: { publishedAt: '2026-10-01', media: { raw: heavy } } },
    { shortcode: 'pending', type: 'post', media: { imageUrl: 'image', metrics: { commentCount: 3 }, raw: heavy },
      coverage: { comments: { status: 'partial', collected: 1 }, replies: { status: 'partial' } } },
  ];
  let transferredBytes = 0;
  let profileProjection: Record<string, unknown> | undefined;
  const database = { collection: (name: string) => {
    if (name === 'registered_profiles') return { find: () => ({ toArray: async () => [{ username: 'clinic' }] }) };
    if (name === 'posts') return { find: (_filter: unknown, options: { projection: Record<string, unknown> }) => ({
      toArray: async () => {
        const rows = posts.map(post => project(post, options.projection));
        transferredBytes += JSON.stringify(rows).length;
        return rows;
      },
    }) };
    if (name === 'profiles') return { findOne: async (_filter: unknown, options: { projection: Record<string, unknown> }) => {
      profileProjection = options.projection;
      // Mongo projects these fields within each array element, excluding preview captions and media.
      assert.equal(options.projection.links, undefined);
      assert.equal(options.projection['links.shortcode'], 1);
      assert.equal(options.projection['links.type'], 1);
      assert.equal(options.projection['discoveryBatch.pendingShortcodes'], 1);
      return { links: [{ shortcode: 'new', type: 'reel', url: 'https://www.instagram.com/reel/new/' }],
        discoveryBatch: { pendingShortcodes: ['pending'] } };
    } };
    return { findOne: async () => null };
  } };
  const service = new MongoQueueService(database as any, {} as any, {} as any, { handle: () => {} } as any);
  const plan = await (service as any).registeredPlan();
  assert.ok(transferredBytes < 2000, `scheduler transferred ${transferredBytes} bytes of captured content`);
  assert.equal(plan.allowed.get('pending'), 'comments');
  assert.equal(plan.allowed.has('finished'), false);
  assert.equal(plan.ownerByTarget.get('pending'), 'clinic');
  assert.ok(profileProjection);
  assert.equal(plan.allowed.get('new'), 'reel');
});

test('image renewal streams only URLs, stops after two tasks and waits before rescanning', async () => {
  let scans = 0, visited = 0, bytes = 0;
  const queued: string[] = [];
  const database = { collection: () => ({
    find: (_filter: unknown, options: { projection: Record<string, unknown> }) => {
      scans++;
      return { batchSize: () => ({ async *[Symbol.asyncIterator]() {
        for (let index = 0; index < 100; index++) {
          const post = { _id: String(index), media: { imageUrl: 'https://example.com/img?oe=1', raw: 'x'.repeat(1_000_000) },
            publishedSnapshot: { media: { imageUrl: 'https://example.com/img?oe=1', raw: 'x'.repeat(1_000_000) } } };
          const selected = project(post, options.projection);
          bytes += JSON.stringify(selected).length;
          visited++;
          yield { ...selected, _id: post._id };
        }
      } }) };
    },
    updateOne: async () => {},
  }) };
  const service = new MongoQueueService(database as any, {} as any, {} as any, { handle: () => {} } as any);
  (service as any).enqueue = async (_kind: string, target: string) => { queued.push(target); };
  await (service as any).enqueueExpiredMedia();
  await (service as any).enqueueExpiredMedia();
  assert.deepEqual(queued, ['0', '1']);
  assert.equal(scans, 1);
  assert.ok(visited <= 3);
  assert.ok(bytes < 2000);
});

test('concurrent planning shares one read but refreshes after completion or failure', async () => {
  let reads = 0;
  let rejectRead = false;
  const database = { collection: () => ({ find: () => ({ toArray: async () => {
    reads++;
    if (rejectRead) throw new Error('database unavailable');
    return [];
  } }) }) };
  const service = new MongoQueueService(database as any, {} as any, {} as any, { handle: () => {} } as any);
  const plan = () => (service as any).registeredPlan();
  const [first, second] = await Promise.all([plan(), plan(), plan()]);
  assert.equal(reads, 1);
  assert.equal(first, second);
  await plan();
  assert.equal(reads, 2);
  rejectRead = true;
  await assert.rejects(plan(), /database unavailable/);
  rejectRead = false;
  await plan();
  assert.equal(reads, 4);
});
