import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from 'mongodb';
import { projectCapture } from '../src/mongo-projection';
import type { CaptureEvent } from '../src/capture-journal';

test('different publications persist concurrently while shared publications retain both sources', { timeout: 3000 }, async t => {
  let release!: () => void;
  let started!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const firstStarted = new Promise<void>(resolve => { started = resolve; });
  t.after(() => release());
  const stored = new Map<string, any>();
  let first = true;
  const db = { collection: (name: string) => name === 'posts' ? {
    findOne: async ({ _id }: { _id: string }) => {
      if (_id === 'shared' && first) { first = false; started(); await held; }
      return stored.get(_id) ?? null;
    },
    updateOne: async ({ _id }: { _id: string }, update: { $set: object; $setOnInsert?: object }) => {
      stored.set(_id, { ...(stored.get(_id) ?? update.$setOnInsert), _id, ...update.$set });
    },
  } : { updateMany: async () => undefined } } as unknown as Db;
  const event = (source: string, shortcode: string): CaptureEvent => ({ id: source, kind: 'links',
    source, capturedAt: '2026-10-02T12:00:00Z', payload: [{ shortcode, type: 'post',
      url: `https://www.instagram.com/p/${shortcode}/` }] });
  const alice = projectCapture(db, event('feed:alice', 'shared'));
  await firstStarted;
  const bobShared = projectCapture(db, event('feed:bob', 'shared'));
  await projectCapture(db, event('feed:bob', 'other'));
  assert.ok(stored.has('other'));
  assert.equal(stored.has('shared'), false);
  release();
  await Promise.all([alice, bobShared]);
  assert.deepEqual(stored.get('shared').sourceKeys, ['feed:alice', 'feed:bob']);
});

test('storing a preview preserves a concurrent publication finalization', async () => {
  const post: Record<string, any> = { _id: 'finished', shortcode: 'finished', type: 'post',
    url: 'https://www.instagram.com/p/finished/', sourceKeys: ['feed'],
    sources: [{ key: 'feed', firstSeen: '2026-10-01', lastSeen: '2026-10-01' }],
    firstSeen: '2026-10-01', lastSeen: '2026-10-01' };
  const db = { collection: () => ({
    findOne: async () => {
      const before = { ...post };
      post.collectionFinalizedAt = '2026-10-02T12:00:00Z';
      post.coverage = { comments: { status: 'complete', collected: 30 } };
      return before;
    },
    updateOne: async (_filter: unknown, update: { $set: object }) => Object.assign(post, update.$set),
    replaceOne: async (_filter: unknown, value: object) => {
      for (const key of Object.keys(post)) delete post[key];
      Object.assign(post, value);
    },
  }) } as unknown as Db;
  await projectCapture(db, { id: 'observation', kind: 'links', source: 'feed',
    capturedAt: '2026-10-02T12:00:01Z', payload: [{ shortcode: 'finished', type: 'post', url: post.url }] });
  assert.equal(post.collectionFinalizedAt, '2026-10-02T12:00:00Z');
  assert.equal(post.coverage.comments.collected, 30);
});
