import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzePeriod } from '../src/jev-period-analysis';

const range = { from: new Date('2026-07-01T03:00:00Z'), to: new Date('2026-10-08T02:59:59Z') };
const reader = (comments: object[]) => ({
  models: { analyses: { findOne: () => ({ lean: async () => ({ answers: { niche: { choice: 'health' } } }) }) } },
  collection: (name: string) => ({ findOne: async () => null,
    aggregate: (pipeline: any[]) => ({ toArray: async () => name === 'comments'
      ? pipeline.at(-1)?.$facet ? [{ heatmap: [], people: [], totals: [], questions: [] }] : comments : [] }) }),
});
const persistence = () => {
  const saved = new Map<string, any>();
  return { saved, store: {
    findOne: async (filter: any) => saved.get(filter._id) ?? null,
    find: (filter: any) => ({ toArray: async () => filter._id.$in.map((id: string) => saved.get(id)).filter(Boolean) }),
    replaceOne: async (filter: any, document: any) => { saved.set(filter._id, document); },
    bulkWrite: async (operations: any[]) => operations.forEach(operation => saved.set(operation.replaceOne.filter._id, operation.replaceOne.replacement)),
  } };
};

test('partial combined response preserves core and explicit retry requests only missing topics', async () => {
  const previousFetch = globalThis.fetch, previousKey = process.env.TYPESAFE_API_KEY;
  process.env.TYPESAFE_API_KEY = 'test-only';
  const { store, saved } = persistence();
  let coreCalls = 0, topicCalls = 0, failing = true;
  const comments = Array.from({ length: 16 }, (_, index) => ({ _id: `recover-${index}`, eventAt: new Date('2026-10-05T13:00:00Z'), text: 'Pergunta' }));
  globalThis.fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body)), evidence = JSON.parse(request.state);
    if (!evidence.comments) return Response.json({}, { status: 400 });
    topicCalls++; if ('c0_sentiment' in request.questions) coreCalls++;
    const answers: Record<string, { choice: string }> = {};
    for (const comment of evidence.comments) {
      for (const category of ['pricing', 'booking', 'contact']) answers[`${comment.id}_${category}`] = { choice: category === 'pricing' ? 'yes' : 'no' };
      answers[`${comment.id}_sentiment`] = { choice: 'positive' }; if (!failing) answers[`${comment.id}_topic`] = { choice: 'care' };
    }
    return Response.json({ answers });
  };
  try {
    const database = reader(comments);
    const first = await analyzePeriod(database as never, 'recover_topics', range, undefined, store as never);
    assert.equal(first.status, 'completed'); assert.equal(first.topicsStatus, 'failed'); assert.equal(first.topics, undefined);
    assert.equal(first.processed, 16); assert.equal(first.sentiment.positive, 16); assert.equal(first.signals.intent, 16);
    assert.equal(coreCalls, 1); assert.equal(topicCalls, 1);
    assert.equal([...saved.values()].filter(row => row.classification?.sentiment === 'positive').length, 16);
    failing = false;
    const resumed = await analyzePeriod(database as never, 'recover_topics', range, undefined, store as never);
    assert.equal(resumed.status, 'completed'); assert.equal(resumed.topicsStatus, 'completed'); assert.equal(resumed.topics?.care, 16);
    assert.equal(coreCalls, 1); assert.equal(topicCalls, 2);
  } finally { globalThis.fetch = previousFetch; if (previousKey === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = previousKey; }
});

test('failed core analysis is retryable instead of permanently cached', async () => {
  const previousFetch = globalThis.fetch, previousKey = process.env.TYPESAFE_API_KEY;
  process.env.TYPESAFE_API_KEY = 'test-only';
  let failing = true;
  globalThis.fetch = async (_url, init) => {
    if (failing) return Response.json({}, { status: 400 });
    const request = JSON.parse(String(init?.body));
    const answers = Object.fromEntries(Object.keys(request.questions).map(key => [key, { choice: key.endsWith('_sentiment') ? 'neutral' : key.endsWith('_topic') ? 'none' : 'no' }]));
    return Response.json({ answers });
  };
  try {
    const database = reader([{ _id: 'retry-core', eventAt: new Date('2026-10-05T13:00:00Z') }]);
    assert.equal((await analyzePeriod(database as never, 'recover_core', range)).status, 'failed');
    failing = false;
    const result = await analyzePeriod(database as never, 'recover_core', range);
    assert.equal(result.status, 'completed'); assert.equal(result.sentiment.neutral, 1);
  } finally { globalThis.fetch = previousFetch; if (previousKey === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = previousKey; }
});
