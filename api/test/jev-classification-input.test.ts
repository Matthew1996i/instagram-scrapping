import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classificationInput, classificationPlan } from '../src/jev-classification-input';
test('large inputs use shared captions and size-planned requests, keeping every comment', () => {
  const comments = Array.from({ length: 2946 }, (_, i) => ({ _id: String(i), shortcode: `post-${Math.floor(i / 30)}`, text: 'Qual o preço da cirurgia?', context: [{ media: { caption: 'Contexto '.repeat(150) } }] }));
  const plans = classificationPlan(comments, new Map(), {});
  assert.ok(plans.length > 1 && plans.length < 30, `planned ${plans.length} requests`);
  assert.deepEqual(plans.flat().map(item => item._id).sort(), comments.map(item => item._id).sort());
  for (const batch of plans) {
    const input = classificationInput(batch, new Map(), {});
    assert.ok(Buffer.byteLength(JSON.stringify(input.state)) <= 64000);
    assert.ok(Buffer.byteLength(JSON.stringify(input.state)) + Buffer.byteLength(JSON.stringify(input.questions)) <= 160000);
    assert.ok(Object.keys(input.state.posts).length < batch.length);
    assert.equal(Object.keys(input.questions).length, batch.length * 7);
  }
});
test('cached sentiments only require topics, and text is never truncated', () => {
  const text = 'a'.repeat(160000);
  const comment = { _id: 'a', shortcode: 'post', text };
  const cached = new Map([['a', { id: 'a', createdAt: '', pricing: 'yes', booking: 'no', contact: 'no', sentiment: 'neutral' as const }]]);
  const input = classificationInput([comment], cached, {});
  assert.deepEqual(Object.keys(input.questions), ['c0_topic']);
  assert.equal(input.state.comments[0].text, text);
  assert.equal(classificationPlan([comment], cached, {}).length, 1);
});
