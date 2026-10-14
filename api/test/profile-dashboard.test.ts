import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoClient } from 'mongodb';
import { dashboardPipeline, profileDashboard } from '../src/profile-dashboard';

test('dashboard aggregation is scoped to a single profile and excludes deleted or unready posts', () => {
  const [match] = dashboardPipeline('alice');
  assert.equal(match.$match.sourceKeys, 'profile:alice');
  assert.deepEqual(match.$match.isDeleted, { $ne: true });
  assert.equal(match.$match.$or.length, 3);
  assert(!dashboardPipeline('alice').some(stage => '$skip' in stage || '$limit' in stage));
});

test('dashboard has no fake totals when the collection is empty', async () => {
  const database = { collection: () => ({ aggregate: () => ({ toArray: async () => [] }) }) };
  assert.deepEqual(await profileDashboard(database as never, 'alice'), { totals: null, types: [] });
});

test('aggregation calculates totals over all publications, preserving zeros and missing metrics', {
  skip: !process.env.DASHBOARD_TEST_MONGODB_URI,
}, async () => {
  const client = await new MongoClient(process.env.DASHBOARD_TEST_MONGODB_URI!).connect();
  const db = client.db(`dashboard_test_${process.pid}_${Date.now()}`);
  try {
    const ready = (shortcode: string, metrics: object, extra: object = {}) => ({ shortcode, type: 'post',
      sourceKeys: ['profile:alice'], mappingCheckpoint: { status: 'complete' }, media: { metrics }, ...extra });
    await db.collection('posts').insertMany([
      ready('one', { likeCount: 20, commentCount: 5, viewCount: 100, playCount: 200 }),
      ready('two', { likeCount: 0, commentCount: 0, shareCount: 0, playCount: 50 }),
      ready('three', { likeCount: 10 }), ready('invalid', { likeCount: -1, commentCount: 'invalid' }),
      ready('deleted', { likeCount: 500, commentCount: 500 }, { isDeleted: true }),
      ready('other', { likeCount: 100 }, { sourceKeys: ['profile:bob'] }),
      { shortcode: 'pending', type: 'post', sourceKeys: ['profile:alice'], media: { metrics: { likeCount: 999 } } },
      ready('snapshot', { likeCount: 999 }, { type: 'reel', publishedSnapshot: { media: {
        caption: 'A real post', metrics: { likeCount: 30, commentCount: 10 } } },
        coverage: { comments: { status: 'complete' }, replies: { status: 'complete' } } }),
    ]);
    const result = await profileDashboard(db, 'alice');
    assert.equal(result.totals?.publications, 5);
    assert.equal(result.totals?.likeCount, 60);
    assert.equal(result.totals?.likeCountKnown, 4);
    assert.equal(result.totals?.commentCount, 15);
    assert.equal(result.totals?.commentCountKnown, 3);
    assert.equal(result.totals?.paired, 3);
    assert.equal(result.totals?.interactions, 65);
    assert.equal(result.totals?.viewCount, 150);
    assert.equal(result.totals?.viewCountKnown, 2);
    assert.equal(result.totals?.shareCountKnown, 1);
    assert.equal(result.totals?.complete, 1);
    assert.equal(result.types.find(row => row._id === 'reel')?.count, 1);
  } finally { await db.dropDatabase(); await client.close(); }
});

import { audiencePipeline, audienceRange, profileAudience } from '../src/profile-audience';

test('audience date range requires bounds, chronological dates and a maximum of one year', () => {
  assert.throws(() => audienceRange());
  assert.throws(() => audienceRange('invalid', 'invalid'));
  assert.throws(() => audienceRange('2026-10-08', '2026-10-01'));
  assert.throws(() => audienceRange('2024-01-01', '2026-01-01'));
  assert(audiencePipeline('alice', audienceRange('2026-10-01', '2026-10-07'))[0].$match.$or.every((branch: any) => branch.sourceKeys === 'profile:alice'));
});

test('audience heatmap and business indicators respect dates, timezone and actual profile replies', {
  skip: !process.env.DASHBOARD_TEST_MONGODB_URI,
}, async () => {
  const client = await new MongoClient(process.env.DASHBOARD_TEST_MONGODB_URI!).connect();
  const db = client.db(`audience_test_${process.pid}_${Date.now()}`);
  try {
    await db.collection<{ _id: string }>('posts').insertMany([
      { _id: 'p1', sourceKeys: ['profile:alice'] }, { _id: 'p2', sourceKeys: ['profile:alice'] },
      { _id: 'p3', sourceKeys: ['profile:alice'], isDeleted: true },
    ]);
    const comment = (_id: string, username: string, createdAt: string, text: string, extra: object = {}) => ({
      _id, username, createdAt, text, sourceKeys: ['profile:alice'], shortcode: 'p1', parentId: null,
      isPlaceholder: false, isDeleted: false, ...extra,
    });
    await db.collection<{ _id: string }>('comments').insertMany([
      comment('c1', 'person1', '2026-10-06T15:10:00Z', 'Quanto custa a consulta?'),
      comment('r1', 'alice', '2026-10-06T15:40:00Z', 'Entre em contato', { parentId: 'c1' }),
      comment('c2', 'person1', '2026-10-07T02:30:00Z', 'Onde fica?', { shortcode: 'p2' }),
      comment('c3', 'person2', '2026-10-08T02:30:00Z', 'Muito bom', { parentId: 'c1' }),
      comment('outside', 'person3', '2026-10-08T03:00:00Z', 'Quero comprar'),
      comment('owner', 'alice', '2026-10-06T15:00:00Z', 'Qual o preço?'),
      comment('placeholder', 'person3', '2026-10-06T15:00:00Z', 'Preço?', { isPlaceholder: true }),
      comment('deleted', 'person3', '2026-10-06T15:00:00Z', 'Preço?', { isDeleted: true }),
      comment('deletedpost', 'person3', '2026-10-06T15:00:00Z', 'Preço?', { shortcode: 'p3' }),
      comment('dateless', 'person3', '', 'Preço?'),
      comment('laterreply', 'alice', '2026-10-08T04:00:00Z', 'Aqui', { parentId: 'c2', shortcode: 'p2' }),
      comment('earlierreply', 'alice', '2026-10-06T15:00:00Z', 'Antes', { parentId: 'c1' }),
      comment('wrongpostreply', 'alice', '2026-10-06T15:11:00Z', 'Outro', { parentId: 'c1', shortcode: 'p2' }),
      comment('deletedreply', 'alice', '2026-10-06T15:11:00Z', 'Removida', { parentId: 'c1', isDeleted: true }),
    ]);
    const range = audienceRange('2026-10-01T03:00:00Z', '2026-10-08T02:59:59.999Z');
    const data = await profileAudience(db, 'alice', range);
    assert.equal(data.totals.comments, 3);
    assert.equal(data.totals.intent, 2);
    assert.equal(data.totals.posts, 2);
    assert.equal(data.people.unique, 2);
    assert.equal(data.people.recurrent, 1);
    assert.equal(data.questions.total, 2);
    assert.equal(data.questions.answered, 1);
    assert.equal(data.questions.responseMinutes, 30);
    assert.deepEqual(data.heatmap.map(cell => [cell.day, cell.hour, cell.count]), [[2, 12, 1], [2, 23, 1], [3, 23, 1]]);
    const empty = await profileAudience(db, 'alice', audienceRange('2026-10-01T03:00:00Z', '2026-10-02T02:59:59.999Z'));
    assert.equal(empty.totals.comments, 0);
    assert.equal(empty.people.unique, 0);
    assert.equal(empty.questions.responseMinutes, null);
    assert.deepEqual(empty.heatmap, []);
  } finally { await db.dropDatabase(); await client.close(); }
});

test('indexed audience date window preserves exact bounds, UTC offsets and BSON dates', {
  skip: !process.env.DASHBOARD_TEST_MONGODB_URI,
}, async () => {
  const client = await new MongoClient(process.env.DASHBOARD_TEST_MONGODB_URI!).connect();
  const db = client.db(`audience_bounds_${process.pid}_${Date.now()}`);
  try {
    await db.collection<{ _id: string }>('posts').insertOne({ _id: 'p', sourceKeys: ['profile:alice'] });
    const times = ['2026-10-06T03:00:00Z', '2026-10-06T00:00:00-03:00',
      new Date('2026-10-06T03:00:00Z'), '2026-10-06T02:59:59.999Z', '2026-10-06T03:00:00.001Z'];
    await db.collection('comments').insertMany(times.map((createdAt, index) => ({
      username: `person${index}`, createdAt, sourceKeys: ['profile:alice'], shortcode: 'p', isPlaceholder: false, text: 'Excelente',
    })));
    const data = await profileAudience(db, 'alice', audienceRange('2026-10-06T03:00:00Z', '2026-10-06T03:00:00Z'));
    assert.equal(data.totals.comments, 3);
    assert.deepEqual(data.heatmap.map(cell => [cell.day, cell.hour, cell.count]), [[2, 0, 3]]);
  } finally { await db.dropDatabase(); await client.close(); }
});
