import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { classifiedComments, providerSlot, type CommentClassification } from '../src/jev-comment-cache';

test('overlapping periods reuse persisted comment classifications, and edited context is analyzed again', async () => {
  const saved = new Map<string, any>();
  const store = { find: (filter: any) => ({ toArray: async () => filter._id.$in.map((id: string) => saved.get(id)).filter(Boolean) }),
    bulkWrite: async (operations: any[]) => operations.forEach(op => saved.set(op.replaceOne.filter._id, op.replaceOne.replacement)) };
  let analyzed = 0;
  const classify = async (batch: any[]) => { analyzed += batch.length; return batch.map(comment => ({ id: comment._id,
    createdAt: comment.eventAt, pricing: 'no', booking: 'yes', contact: 'no', sentiment: 'neutral' } as CommentClassification)); };
  const first = Array.from({ length: 20 }, (_, index) => ({ _id: String(index), eventAt: '2026-10-06T03:00:00Z', text: 'Quero agendar' }));
  const result = await classifiedComments(first, 'comment-cache-test', classify, store as never);
  assert.equal(result.length, 20); assert.equal(analyzed, 20); assert.equal(saved.size, 20);
  await classifiedComments(first.slice(5), 'comment-cache-test', classify, store as never);
  assert.equal(analyzed, 20);
  await classifiedComments([{ ...first[0], text: 'Já agendei' }], 'comment-cache-test', classify, store as never);
  assert.equal(analyzed, 21);
});

test('provider calls run concurrently with a shared maximum of two', async () => {
  let running = 0, maximum = 0;
  await Promise.all(Array.from({ length: 12 }, () => providerSlot(async () => {
    running++; maximum = Math.max(maximum, running);
    await new Promise(resolve => setTimeout(resolve, 5)); running--;
  })));
  assert.equal(maximum, 2); assert.equal(running, 0);
});

test('one request receives the entire missing input and a failed request is retried as a single input', async () => {
  const comments = Array.from({ length: 750 }, (_, index) => ({ _id: `whole-${index}`, eventAt: '2026-10-06T03:00:00Z' }));
  let calls = 0;
  await assert.rejects(classifiedComments(comments, 'whole-input-test', async batch => {
    calls++; assert.equal(batch.length, 750); throw new Error('Unavailable');
  }));
  assert.equal(calls, 1);
  const result = await classifiedComments(comments, 'whole-input-test', async batch => {
    calls++; assert.equal(batch.length, 750);
    return batch.map(comment => ({ id: comment._id, createdAt: comment.eventAt,
      pricing: 'no', booking: 'no', contact: 'no', sentiment: 'neutral' } as CommentClassification));
  });
  assert.equal(calls, 2); assert.equal(result.length, 750);
});

test('legacy core and topic caches are combined without a provider call', async () => {
  const saved = new Map<string, any>();
  const store = { find: (filter: any) => ({ toArray: async () => filter._id.$in.map((id: string) => saved.get(id)).filter(Boolean) }),
    bulkWrite: async (operations: any[]) => operations.forEach(op => saved.set(op.replaceOne.filter._id, op.replaceOne.replacement)) };
  const comments = [{ _id: 'legacy-topic-test', eventAt: '2026-10-06T03:00:00Z' }];
  const core = { id: comments[0]._id, createdAt: comments[0].eventAt, pricing: 'yes', booking: 'no', contact: 'no', sentiment: 'neutral' } as CommentClassification;
  await classifiedComments(comments, 'legacy-upgrade', async () => [core], store as never);
  await classifiedComments(comments, 'topics-v1:legacy-upgrade', async () => [{ ...core, topic: 'services' }], store as never);
  const result = await classifiedComments(comments, 'legacy-upgrade', async () => { throw Error('Unexpected paid request'); }, store as never, { requireTopic: true });
  assert.equal(result[0].pricing, 'yes'); assert.equal(result[0].topic, 'services');
});

test('legacy classifications survive process memory loss and are upgraded from durable storage', async () => {
  const comment = { _id: 'legacy-durable', eventAt: '2026-10-06T03:00:00Z', text: 'Qual valor?' };
  const scope = 'durable-upgrade';
  const key = (context: string) => `comment:${createHash('sha256').update('context-v1').update(context)
    .update(process.env.JEV_MODEL || 'jev-latest').update(JSON.stringify(comment)).digest('hex')}`;
  const core = { id: comment._id, createdAt: comment.eventAt, pricing: 'yes', booking: 'no', contact: 'no', sentiment: 'neutral' };
  const saved = new Map<string, any>([[key(scope), { _id: key(scope), classification: core }],
    [key(`topics-v1:${scope}`), { _id: key(`topics-v1:${scope}`), classification: { ...core, topic: 'services' } }]]);
  const store = { find: (filter: any) => ({ toArray: async () => filter._id.$in.map((id: string) => saved.get(id)).filter(Boolean) }),
    bulkWrite: async (operations: any[]) => operations.forEach(op => saved.set(op.replaceOne.filter._id, op.replaceOne.replacement)) };
  const result = await classifiedComments([comment], scope, async () => { throw Error('Unexpected provider call'); }, store as never, { requireTopic: true });
  assert.equal(result[0].topic, 'services'); assert.equal(saved.get(key(scope)).classification.topic, 'services');
});

test('concurrent overlapping periods share in-flight comment batches', async () => {
  const comments = Array.from({ length: 20 }, (_, index) => ({ _id: `overlap-${index}` }));
  let count = 0;
  const classify = async (batch: any[]) => { count += batch.length; await new Promise(resolve => setImmediate(resolve));
    return batch.map(comment => ({ id: comment._id, createdAt: '', pricing: 'no', booking: 'no', contact: 'no', sentiment: 'neutral' } as CommentClassification)); };
  const [first, second] = await Promise.all([classifiedComments(comments, 'concurrent-test', classify),
    classifiedComments(comments.slice(5), 'concurrent-test', classify)]);
  assert.equal(first.length, 20); assert.equal(second.length, 15); assert.equal(count, 20);
});

test('successful planned blocks are retained when a later provider block fails', async () => {
  const comments = [{ _id: 'planned-success-a' }, { _id: 'planned-success-b' }];
  const result = (id: string) => ({ id, createdAt: '', pricing: 'no', booking: 'no', contact: 'no', sentiment: 'neutral' as const, topic: 'none' });
  await assert.rejects(classifiedComments(comments, 'planned-failure', async (_batch, _cached, save) => {
    await save([result(comments[0]._id)]); throw Error('Later block failed');
  }));
  let requested: string[] = [];
  const recovered = await classifiedComments(comments, 'planned-failure', async batch => {
    requested = batch.map(comment => comment._id); return batch.map(comment => result(comment._id));
  });
  assert.deepEqual(requested, [comments[1]._id]); assert.equal(recovered.length, 2);
});

test('reviews each old classification once for the updated comment taxonomy', async () => {
  const comments = [{ _id: 'policy-negative', text: 'Tenho medo', eventAt: '2026-10-08T12:00:00Z' }, { _id: 'policy-neutral', text: 'Onde fica?', eventAt: '2026-10-08T12:00:00Z' }];
  const base = { createdAt: '2026-10-08T12:00:00Z', pricing: 'no', booking: 'no', contact: 'no', topic: 'none' };
  await classifiedComments(comments, 'policy-review-test', async batch => batch.map(comment => ({ ...base, id: comment._id, sentiment: comment._id === 'policy-negative' ? 'negative' : 'neutral' })));
  let reviewed = 0;
  const classify = async (batch: any[]) => { reviewed += batch.length;  return batch.map(comment => ({ ...base, id: comment._id, sentiment: 'neutral' as const, sentimentVersion: 4, feedback: 'none' })); };
  const result = await classifiedComments(comments, 'policy-review-test', classify, undefined, { reviewNegative: true });
  assert.equal(reviewed, 2); assert.equal(result[0].sentiment, 'neutral');
  await classifiedComments(comments, 'policy-review-test', classify, undefined, { reviewNegative: true });
  assert.equal(reviewed, 2);
});
