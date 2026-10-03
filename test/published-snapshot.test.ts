import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Db } from 'mongodb';
import { projectCapture } from '../src/mongo-projection';
import { MongoDatabaseService } from '../src/database.mongo.service';
import { MongoQueueService } from '../src/queue.mongo.service';

const completeCoverage = { status: 'complete', collected: 1, nextCursor: null, reason: null, fetchedAt: '2026-10-02T10:00:00Z' };
const oldMedia = { shortcode: 'example', type: 'post', url: 'https://www.instagram.com/p/example/',
  imageUrl: 'old.jpg', caption: 'Old caption', fetchedAt: '2026-10-02T10:00:00Z', metrics: { commentCount: 1 } };

test('refresh preserves the complete display snapshot before replacing live media', async () => {
  const post: Record<string, any> = { _id: 'example', ...oldMedia, media: oldMedia,
    sourceKeys: ['media:example'], sources: [{ key: 'media:example', firstSeen: oldMedia.fetchedAt, lastSeen: oldMedia.fetchedAt }],
    firstSeen: oldMedia.fetchedAt, lastSeen: oldMedia.fetchedAt,
    coverage: { comments: completeCoverage, replies: completeCoverage }, collectionFinalizedAt: oldMedia.fetchedAt };
  const db = { collection: (name: string) => ({
    findOne: async () => name === 'posts' ? structuredClone(post) : null,
    find: () => ({ toArray: async () => [] }),
    updateOne: async (_filter: unknown, update: { $set?: object }) => {
      if (name === 'posts') Object.assign(post, structuredClone(update.$set));
    }, updateMany: async () => undefined,
  }) } as unknown as Db;
  await projectCapture(db, { id: 'refresh', source: 'media:example', kind: 'media',
    capturedAt: '2026-10-02T11:00:00Z', payload: { ...oldMedia, imageUrl: 'new.jpg',
      fetchedAt: '2026-10-02T11:00:00Z', metrics: { commentCount: 3 } } });
  assert.equal(post.media.imageUrl, 'new.jpg');
  assert.equal(post.publishedSnapshot.media.imageUrl, 'old.jpg');
  assert.equal(post.publishedSnapshot.collectedCommentCount, 1);
  assert.equal(post.collectionFinalizedAt, oldMedia.fetchedAt);
});

test('stored publication includes soft-deleted comments and uses the last published media', async () => {
  const database = new MongoDatabaseService();
  const post = { type: 'post', media: { ...oldMedia, caption: 'Unfinished refresh' },
    publishedSnapshot: { media: oldMedia }, isDeleted: true, deletedAt: '2026-10-02T12:00:00Z' };
  const comments = [{ _id: 'deleted', shortcode: 'example', text: 'Preserved text',
    isDeleted: true, deletedAt: post.deletedAt, parentId: 'parent' }];
  Object.defineProperty(database, 'database', { value: { collection: (name: string) => ({
    findOne: async () => post,
    find: (filter: Record<string, unknown>) => {
      if (name === 'comments') assert.equal('isDeleted' in filter, false);
      return { sort: () => ({ toArray: async () => name === 'comments' ? comments : [] }) };
    },
  }) } });
  const stored = await database.mediaSnapshot('example');
  assert.equal(stored?.caption, 'Old caption');
  assert.equal(stored?.is_deleted, true);
  assert.equal(stored?.comments[0].is_deleted, true);
  assert.equal(stored?.comments[0].text, 'Preserved text');
  assert.equal(stored?.comments[0].parent_id, 'parent');
});

test('only a complete refresh promotes a new published snapshot', async () => {
  const post: Record<string, any> = { _id: 'example', sourceKeys: ['profile:alice'], media: oldMedia,
    collectionFinalizedAt: oldMedia.fetchedAt, refreshRequestedAt: oldMedia.fetchedAt,
    coverage: { comments: { ...completeCoverage, status: 'partial' }, replies: completeCoverage },
    publishedSnapshot: { media: { ...oldMedia, caption: 'Previously published' } } };
  const database = { collection: (name: string) => ({
    findOne: async () => name === 'posts' ? structuredClone(post) : { _id: 'instagram:alice' },
    countDocuments: async () => 1,
    updateOne: async (_filter: unknown, update: { $set: object }) => {
      Object.assign(post, structuredClone(update.$set)); return { modifiedCount: 1 };
    },
    find: () => ({ toArray: async () => [] }),
  }) };
  const queue = new MongoQueueService(database as any, {} as any, {} as any);
  const finalize = (queue as any).finalizeRegisteredPost.bind(queue);
  assert.equal(await finalize('example'), false);
  assert.equal(post.publishedSnapshot.media.caption, 'Previously published');
  post.coverage.comments = completeCoverage;
  post.media = { ...oldMedia, metrics: { commentCount: 10 } };
  assert.equal(await finalize('example'), true);
  assert.equal(post.publishedSnapshot.media.caption, oldMedia.caption);
  assert.equal(post.publishedSnapshot.collectedCommentCount, 1);
  assert.equal(post.publishedSnapshot.media.metrics.commentCount, 10, 'retain the reported count as source data');
  assert.equal(post.refreshRequestedAt, null);
});
