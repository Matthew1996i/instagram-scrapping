import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextProfilePublication } from '../src/profile-collection-plan';
import { publicationReady, publicationVisible, type PublishedSnapshot } from '../src/publication-readiness';
import { rateLimitCooldownMs } from '../src/instagram-session';
import { linksToRefresh, missingCommentFilter, preserveProfileDiscovery, previewChanged, storedCommentFields } from '../src/mongo-projection';
import { jobParameters as mongoJobParameters } from '../src/queue.mongo.service';

test('registered publications run newest first and finish comments before advancing', () => {
  const links = ['new', 'middle', 'old'].map(shortcode => ({ shortcode,
    type: 'post' as const, url: `https://www.instagram.com/p/${shortcode}/` }));
  assert.deepEqual(nextProfilePublication(links, []), { kind: 'post', target: 'new' });
  assert.deepEqual(nextProfilePublication(links, [{ shortcode: 'new', type: 'post',
    media: { imageUrl: 'https://cdn.example/new.jpg', metrics: { commentCount: 3 } },
    coverage: { comments: { status: 'partial', nextCursor: 'cursor' } } }]),
  { kind: 'comments', target: 'new' });
  assert.deepEqual(nextProfilePublication(links, [{ shortcode: 'new', type: 'post',
    media: { imageUrl: 'https://cdn.example/new.jpg', metrics: { commentCount: 3 } },
    coverage: { comments: { status: 'complete', collected: 3 }, replies: { status: 'complete' } },
    collectedCommentCount: 3,
    collectionFinalizedAt: '2026-10-01T00:00:00Z' }]), { kind: 'post', target: 'middle' });
});

test('a reported count mismatch does not stop the next post after pagination is exhausted', () => {
  const links = ['first', 'second'].map(shortcode => ({ shortcode, type: 'reel' as const,
    url: `https://www.instagram.com/reel/${shortcode}/` }));
  const first = { shortcode: 'first', type: 'reel' as const,
    media: { imageUrl: 'https://cdn.example/first.jpg', metrics: { commentCount: 3829 } },
    coverage: { comments: { status: 'complete' as const, collected: 27 },
      replies: { status: 'complete' as const } }, collectedCommentCount: 27,
    collectionFinalizedAt: '2026-10-02T10:00:00Z', collectionFailedAt: '2026-10-02T11:00:00Z' };
  assert.equal(publicationReady(first, 27), true);
  assert.deepEqual(nextProfilePublication(links, [first]), { kind: 'reel', target: 'second' });
  assert.equal(publicationReady(first, 26), false, 'every collected comment must be persisted');
  const partial = { ...first, coverage: { ...first.coverage,
    comments: { status: 'partial' as const, collected: 27, nextCursor: 'more' } } };
  assert.deepEqual(nextProfilePublication(links, [partial]), { kind: 'comments', target: 'first' });
});

test('a shared publication remains first until all comments are collected', () => {
  const links = ['shared', 'own'].map(shortcode => ({ shortcode, type: 'post' as const,
    url: `https://www.instagram.com/p/${shortcode}/` }));
  assert.deepEqual(nextProfilePublication(links, []), { kind: 'post', target: 'shared' });
  assert.deepEqual(nextProfilePublication(links, [{ shortcode: 'shared', type: 'post',
    media: { imageUrl: 'https://cdn.example/shared.jpg', metrics: { commentCount: 20 } },
    coverage: { comments: { status: 'partial', collected: 19 }, replies: { status: 'partial' } },
    collectedCommentCount: 19 }]), { kind: 'comments', target: 'shared' });
});

test('published posts stay visible during partial refreshes and after soft deletion', () => {
  const published = { collectionFinalizedAt: '2026-10-02T10:00:00Z',
    media: { imageUrl: 'image', metrics: { commentCount: 4 } },
    coverage: { comments: { status: 'partial' as const }, replies: { status: 'partial' as const } } };
  assert.equal(publicationReady(published, 3), false);
  assert.equal(publicationVisible(published), true);
  assert.equal(publicationVisible({ ...published, isDeleted: true } as typeof published), true);
  assert.equal(publicationVisible({}), false);
  assert.equal(publicationVisible({ publishedSnapshot: { publishedAt: '2026-10-02' } as PublishedSnapshot }), true);
});

test('refreshes cannot starve initial mapping and resume comments without restarting media', () => {
  const links = ['published', 'new'].map(shortcode => ({ shortcode, type: 'post' as const,
    url: `https://www.instagram.com/p/${shortcode}/` }));
  const post = { shortcode: 'published', type: 'post' as const, publishedSnapshot: {},
    collectionFinalizedAt: '2026-10-02T10:00:00Z', refreshRequestedAt: '2026-10-02T11:00:00Z',
    media: { imageUrl: 'image', fetchedAt: '2026-10-02T11:01:00Z', metrics: { commentCount: 4 } },
    coverage: { comments: { status: 'partial' as const } } };
  assert.deepEqual(nextProfilePublication(links, [post]), { kind: 'post', target: 'new' });
  assert.deepEqual(nextProfilePublication(links.slice(0, 1), [post]), { kind: 'comments', target: 'published' });
  assert.equal(nextProfilePublication(links.slice(0, 1), [{ ...post, isDeleted: true }]), null);
});

test('profile scans share a deduplication key across discovery limits', () => {
  assert.equal(mongoJobParameters('profile', 'ipr.blefaroplastia', '50').key,
    mongoJobParameters('profile', 'ipr.blefaroplastia', '2000').key);
});

test('rate limit cooldown increases through the configured retry stages', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(rateLimitCooldownMs),
    [15, 45, 60, 180, 180].map(minutes => minutes * 60_000));
});

test('mapped posts are skipped until their timeline snapshot changes, even after reaching the new-post cap', () => {
  const links = ['done', 'next'].map(shortcode => ({ shortcode, type: 'post' as const,
    url: `https://www.instagram.com/p/${shortcode}/` }));
  const done = { shortcode: 'done', type: 'post' as const, collectionFinalizedAt: '2026-10-01T00:00:00Z',
    media: { imageUrl: 'https://cdn.example/done.jpg', metrics: { commentCount: 0 } },
    coverage: { comments: { status: 'complete' as const, collected: 0 },
      replies: { status: 'complete' as const } }, collectedCommentCount: 0 };
  assert.equal(nextProfilePublication(links, [done], false), null);
  assert.deepEqual(nextProfilePublication(links, [{ ...done, refreshRequestedAt: '2026-10-01T01:00:00Z' }], false),
    { kind: 'post', target: 'done' });
  assert.deepEqual(nextProfilePublication(links, [done], true), { kind: 'post', target: 'next' });
});

test('a finalized post with a changed preview metric is scheduled for media refresh', () => {
  const link = { shortcode: 'changed', type: 'post' as const, url: 'https://www.instagram.com/p/changed/' };
  const post = { shortcode: 'changed', type: 'post' as const, collectionFinalizedAt: '2026-10-04T07:06:54Z',
    lastSeen: '2026-10-04T07:38:00Z',
    media: { imageUrl: 'https://cdn.example/changed.jpg', metrics: { commentCount: 31, repostCount: null } },
    preview: { metrics: { commentCount: 31, repostCount: 1 } },
    coverage: { comments: { status: 'complete' as const, collected: 30 }, replies: { status: 'complete' as const } },
    collectedCommentCount: 30 };
  assert.deepEqual(nextProfilePublication([link], [post]), { kind: 'post', target: 'changed' });
  assert.equal(nextProfilePublication([link], [{ ...post, collectionFinalizedAt: '2026-10-04T07:39:00Z' }]), null);
});

test('snapshot comparison ignores rotating image URLs and detects actual profile metrics changes', () => {
  const previous = { imageUrl: 'https://cdn.example/old', caption: 'texto', publishedAt: '2026-10-01',
    metrics: { likeCount: 10, commentCount: 2 } } as any;
  assert.equal(previewChanged(previous, { ...previous, imageUrl: 'https://cdn.example/new' }), false);
  assert.equal(previewChanged(previous, { ...previous, metrics: { likeCount: 11, commentCount: 2 } }), true);
  assert.equal(previewChanged(previous, { ...previous, metrics: { ...previous.metrics, repostCount: 2 } }), true);
  assert.equal(previewChanged(previous, { ...previous, caption: 'texto atualizado' }), true);
});

test('profile persistence skips known unchanged links and refreshes changed snapshots', () => {
  const source = 'profile:example';
  const link = (shortcode: string, likeCount: number) => ({ shortcode, type: 'post' as const,
    url: `https://www.instagram.com/p/${shortcode}/`,
    preview: { imageUrl: null, caption: 'caption', publishedAt: null, metrics: { likeCount } } });
  const links = [link('known', 10), link('changed', 11), link('new', 0)];
  const known = [
    { _id: 'known', type: 'post' as const, sourceKeys: [source], preview: link('known', 10).preview },
    { _id: 'changed', type: 'post' as const, sourceKeys: [source], preview: link('changed', 10).preview },
  ];
  assert.deepEqual(linksToRefresh(links, known, source).map(item => item.shortcode), ['changed', 'new']);
  assert.deepEqual(linksToRefresh([link('shared', 10)], [{ ...known[0], _id: 'shared' }], source)
    .map(item => item.shortcode), []);
  assert.deepEqual(linksToRefresh([link('shared', 10)], [{ ...known[0], _id: 'shared' }],
    'profile:other').map(item => item.shortcode), ['shared']);
});

test('missing comments are soft deleted only after complete enumeration', () => {
  const coverage = { status: 'complete' as const, collected: 1, nextCursor: null, reason: null };
  const result = { shortcode: 'post', comments: [{ id: 'still-here' } as any], coverage,
    repliesCoverage: { ...coverage, status: 'partial' as const }, finalSnapshot: true };
  assert.deepEqual(missingCommentFilter(result), { shortcode: 'post', isPlaceholder: false,
    isDeleted: { $ne: true }, _id: { $nin: ['still-here'] }, parentId: null });
  assert.equal(missingCommentFilter({ ...result, finalSnapshot: false }), null);
  assert.equal(missingCommentFilter({ ...result, coverage: { ...coverage, status: 'partial' } }), null);
  assert.equal(missingCommentFilter(result, 3), null, 'a count mismatch cannot confirm deletion');
  assert.deepEqual(missingCommentFilter({ ...result, repliesCoverage: coverage }), { shortcode: 'post',
    isPlaceholder: false, isDeleted: { $ne: true }, _id: { $nin: ['still-here'] } });
});

test('resumed comments omit Mongo-managed fields before upsert', () => {
  const stored = { id: '123', username: 'person', text: 'Olá', firstSeen: '2026-10-01',
    _id: '123', fetchedAt: '2026-10-01', lastSeen: '2026-10-01' };
  const fields = storedCommentFields(stored as any);
  assert.equal(fields.id, '123');
  assert.equal(fields.text, 'Olá');
  assert.equal('firstSeen' in fields, false);
  assert.equal('_id' in fields, false);
  assert.equal('fetchedAt' in fields, false);
});

test('an intermediate profile snapshot retains publications discovered in earlier scans', () => {
  const link = (shortcode: string) => ({ shortcode, type: 'post' as const,
    url: `https://www.instagram.com/p/${shortcode}/` });
  const current = { username: 'example', links: [link('new')], discoveredCount: 1,
    discoveryComplete: false } as any;
  const previous = { links: [link('new'), link('older')], discoveredCount: 2, discoveryComplete: false };
  assert.deepEqual(preserveProfileDiscovery(current, previous).links, previous.links);
  assert.equal(preserveProfileDiscovery(current, previous).discoveredCount, 2);
  assert.equal(preserveProfileDiscovery({ ...current, discoveryComplete: true }, previous).discoveredCount, 1);
});

test('a delayed comment retry yields to another unpublished post in the same profile', () => {
  const links = ['stalled', 'next'].map(shortcode => ({ shortcode, type: 'post' as const,
    url: `https://www.instagram.com/p/${shortcode}/` }));
  const stalled = { shortcode: 'stalled', type: 'post' as const,
    media: { imageUrl: 'https://cdn.example/first.jpg', metrics: { commentCount: 30 } },
    coverage: { comments: { status: 'partial' as const, nextCursor: null } },
    collectionRetryAt: new Date(Date.now() + 300_000).toISOString() };
  assert.deepEqual(nextProfilePublication(links, [stalled]), { kind: 'post', target: 'next' });
  assert.deepEqual(nextProfilePublication(links, [{ ...stalled,
    collectionRetryAt: new Date(Date.now() - 1000).toISOString() }]),
  { kind: 'comments', target: 'stalled' });
});
