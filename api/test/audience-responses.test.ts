import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoClient } from 'mongodb';
import { audienceRange, profileAudience } from '../src/profile-audience';

test('shared post owners are excluded from audience and all consecutive or nested replies count as service', {
  skip: !process.env.DASHBOARD_TEST_MONGODB_URI,
}, async () => {
  const client = await new MongoClient(process.env.DASHBOARD_TEST_MONGODB_URI!).connect();
  const db = client.db(`audience_replies_${process.pid}_${Date.now()}`);
  try {
    await db.collection<{ _id: string }>('posts').insertOne({ _id: 'shared', sourceKeys: ['profile:clinic_branch'],
      media: { owner: { username: 'clinic' } } });
    const comment = (_id: string, username: string, minute: number, text: string, parentId: string | null) => ({
      _id, username, text, parentId, createdAt: `2026-10-06T15:${String(minute).padStart(2, '0')}:00.000Z`,
      shortcode: 'shared', sourceKeys: ['profile:clinic_branch'], isPlaceholder: false,
    });
    await db.collection<{ _id: string }>('comments').insertMany([
      comment('q1', 'client', 0, 'Qual o valor?', null),
      comment('r1', 'clinic', 10, 'Vamos ajudar, fale conosco', 'q1'),
      comment('r2', 'clinic', 15, 'Temos agenda na terça', 'r1'),
      comment('q2', 'client', 20, 'E qual o endereço?', 'r1'),
      comment('r3', 'clinic', 25, 'No centro', 'q2'),
      comment('owner_broadcast', 'clinic', 30, 'Agende sua consulta?', null),
      comment('selected_profile', 'clinic_branch', 35, 'Nossa clínica', null),
    ]);
    const result = await profileAudience(db, 'clinic_branch', audienceRange('2026-10-06T03:00:00Z', '2026-10-07T02:59:59.999Z'));
    assert.equal(result.totals.comments, 2); assert.equal(result.people.unique, 1);
    assert.equal(result.questions.total, 2); assert.equal(result.questions.answered, 2);
    assert.equal(result.questions.replies, 3); assert.equal(result.questions.answeredComments, 2);
    assert.equal(result.questions.responseMinutes, 7.5);
    assert.equal(result.questions.evidence.find(comment => comment.id === 'q1')?.responses.length, 2);
    assert.equal(result.questions.evidence.find(comment => comment.id === 'q2')?.responses[0].text, 'No centro');
    assert.equal(result.heatmap.reduce((sum, cell) => sum + cell.count, 0), 2);
  } finally { await db.dropDatabase(); await client.close(); }
});
