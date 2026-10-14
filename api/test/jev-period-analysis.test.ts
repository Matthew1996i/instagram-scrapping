import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audienceCell, cellMatch } from '../src/audience-cell';
import { analyzePeriod, periodStatus } from '../src/jev-period-analysis';

const range = { from: new Date('2026-10-01T03:00:00Z'), to: new Date('2026-10-08T02:59:59Z') };
function reader(comments: object[]) {
  return { models: { analyses: { findOne: () => ({ lean: async () => ({ answers: { niche: { choice: 'health' } } }) }) } },
    collection: (name: string) => ({ findOne: async () => null,
      aggregate: (pipeline: any[]) => ({ toArray: async () => name === 'comments'
        ? pipeline.at(-1)?.$facet ? [{ heatmap: [], people: [], totals: [], questions: [] }] : comments : [] }) }) };
}

test('heatmap drilldown validates both axes and uses São Paulo weekdays and hours', () => {
  assert.equal(audienceCell(), undefined);
  assert.deepEqual(audienceCell('1', '0'), { day: 1, hour: 0 });
  for (const pair of [['0', '1'], ['8', '1'], ['1', '24'], ['1', '-1'], ['1.5', '1'], ['1', undefined]])
    assert.throws(() => audienceCell(pair[0], pair[1]));
  assert.equal(cellMatch({ day: 7, hour: 23 }).$match.$expr.$and[0].$eq[0].$isoDayOfWeek.timezone, 'America/Sao_Paulo');
});

test('one combined call analyzes all comments and date changes reuse classifications', async () => {
  const oldFetch = globalThis.fetch, oldKey = process.env.TYPESAFE_API_KEY;
  process.env.TYPESAFE_API_KEY = 'test-only-credential';
  let calls = 0;
  globalThis.fetch = async (_url, init) => {
    calls++;
    const request = JSON.parse(String(init?.body)), evidence = JSON.parse(request.state);
    if (!evidence.comments) return Response.json({ error: 'Summary rejected' }, { status: 400 });
    const answers: Record<string, object> = {};
    for (const comment of evidence.comments) {
      assert.equal(comment.text, 'Quero agendar; qual o valor?');
      assert.equal(evidence.posts[comment.post][0].media.caption, 'Contexto médico');
      for (const category of ['pricing', 'booking', 'contact']) answers[`${comment.id}_${category}`] = { choice: category === 'contact' ? 'no' : 'yes' };
      answers[`${comment.id}_sentiment`] = { choice: 'neutral' };
      answers[`${comment.id}_topic`] = { choice: 'services' };
    }
    return Response.json({ model: 'test', answers });
  };
  try {
    const database = reader(Array.from({ length: 16 }, (_, index) => ({ _id: String(index), eventAt: new Date('2026-10-05T13:00:00Z'), text: 'Quero agendar; qual o valor?', context: [{ media: { caption: 'Contexto médico' } }] })));
    const [first, second] = await Promise.all([analyzePeriod(database as never, 'period_test', range), analyzePeriod(database as never, 'period_test', range)]);
    assert.strictEqual(first, second);
    for (let count = 0; count < 50 && periodStatus('period_test', range)?.status === 'processing'; count++) await new Promise(resolve => setImmediate(resolve));
    const result = periodStatus('period_test', range)!;
    assert.equal(result.status, 'completed'); assert.equal(result.processed, 16);
    assert.equal(result.topics?.services, 16); // Topics and core classifications arrive together.
    assert.deepEqual(result.signals, { pricing: 16, booking: 16, contact: 0, intent: 16, uncertain: 0 });
    assert.deepEqual(result.sentiment, { positive: 0, neutral: 16, negative: 0, unclear: 0 });
    assert.equal(calls, 1);
    await analyzePeriod(database as never, 'period_test', range);
    assert.equal(calls, 1);
    assert.equal(periodStatus('period_test', range, { day: 1, hour: 10 }), null);
    const cell = await analyzePeriod(database as never, 'period_test', range, { day: 1, hour: 10 });
    assert.equal(cell.total, 16); assert.equal(cell.sentiment.neutral, 16); assert.equal(calls, 1);
    assert.equal(periodStatus('period_test', { ...range, from: new Date('2026-10-02T03:00:00Z') }), null);
    const changedRange = { ...range, from: new Date('2026-10-04T23:30:00Z') };
    const shifted = await analyzePeriod(database as never, 'period_test', changedRange);
    assert.equal(shifted.sentiment.neutral, 16); assert.equal(shifted.topics?.services, 16);
    assert.equal(calls, 1);

  } finally { globalThis.fetch = oldFetch; if (oldKey === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = oldKey; }
});

test('persisted analysis is returned before evidence or provider calls, including after a server restart', async () => {
  const saved = { status: 'completed', from: range.from.toISOString(), to: range.to.toISOString(), total: 5, processed: 5,
    signals: { pricing: 1, booking: 2, contact: 0, intent: 2, uncertain: 0 },
    sentiment: { positive: 3, neutral: 2, negative: 0, unclear: 0 } };
  const store = { findOne: async () => ({ hash: 'persisted', result: saved }) };
  const result = await analyzePeriod({} as never, 'persisted_test', range, undefined, store as never);
  assert.strictEqual(result, saved);
  assert.equal(result.status, 'completed');
});

test('missing configuration never fabricates contextual analysis', async () => {
  const oldKey = process.env.TYPESAFE_API_KEY;
  delete process.env.TYPESAFE_API_KEY;
  try {
    const result = await analyzePeriod(reader([{ text: 'Qual valor?' }]) as never, 'unconfigured_test', range);
    assert.equal(result.status, 'not_configured'); assert.equal(result.processed, 0);
  } finally { if (oldKey !== undefined) process.env.TYPESAFE_API_KEY = oldKey; }
});
