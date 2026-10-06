import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoDatabaseService } from '../src/database.mongo.service';

function fixture() {
  const post: any = { _id: 'Example1', sourceKeys: [], media: { shortcode: 'Example1', imageUrl: 'https://old/image',
    caption: 'Original', publishedAt: '2026-10-01', metrics: { likeCount: 10, commentCount: 2, shareCount: 3 } },
    coverage: { comments: { status: 'complete', collected: 2 }, replies: { status: 'complete' } } };
  const writes: Array<{ name: string; update: any }> = [];
  const saved: any[] = [];
  const service = new MongoDatabaseService() as any;
  service.collection = (name: string) => ({
    findOne: async () => structuredClone(post), countDocuments: async () => 2,
    updateOne: async (_query: any, update: any) => { writes.push({ name, update }); return { modifiedCount: 1 }; },
  });
  service.journal = { save: async (_kind: string, _source: string, payload: any) => { saved.push(payload); } };
  return { service, post, writes, saved };
}

test('a changed comment counter preserves known media and reopens only comment coverage', async () => {
  const f = fixture();
  await f.service.saveMedia({ shortcode: 'Example1', fetchedAt: '2026-10-04', imageUrl: null,
    caption: '', publishedAt: null, metrics: { commentCount: 3, likeCount: null, shareCount: null } });
  assert.equal(f.saved[0].imageUrl, 'https://old/image');
  assert.equal(f.saved[0].caption, 'Original');
  assert.equal(f.saved[0].metrics.likeCount, 10);
  assert.equal(f.saved[0].metrics.shareCount, 3);
  assert.equal(f.saved[0].metrics.commentCount, 3);
  const reset = f.writes.find(write => write.name === 'posts')!;
  assert.equal(reset.update.$set['coverage.comments.status'], 'partial');
  assert.equal(reset.update.$set['coverage.comments.nextCursor'], null);
  assert.equal(f.writes.at(-1)?.update.$set.status, 'pending_comments');
});

test('like-only divergences save the changed counter without resetting complete comments', async () => {
  const f = fixture();
  await f.service.saveMedia({ shortcode: 'Example1', fetchedAt: '2026-10-04', metrics: { likeCount: 11, commentCount: 2 } });
  assert.equal(f.saved[0].metrics.likeCount, 11);
  assert.equal(f.writes.some(write => write.name === 'posts'), false);
  assert.equal(f.writes.at(-1)?.update.$set.status, 'resolved');
});

test('a failed media commit cannot mark its divergence resolved', async () => {
  const f = fixture();
  f.service.journal.save = async () => { throw new Error('database unavailable'); };
  await assert.rejects(f.service.saveMedia({ shortcode: 'Example1', fetchedAt: 'now', metrics: { likeCount: 11 } }));
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].update.$set.status, 'pending');
});
