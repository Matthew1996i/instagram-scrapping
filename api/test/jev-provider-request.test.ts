import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestJev } from '../src/jev-provider-request';

test('503 retries are bounded and recover with increasing delays', async () => {
  let calls = 0; const delays: number[] = [];
  const result = await requestJev('test', {}, {}, {
    fetch: async () => ++calls < 3 ? Response.json({}, { status: 503 }) : Response.json({ answers: {} }),
    sleep: async delay => { delays.push(delay); },
  });
  assert.deepEqual(result.answers, {}); assert.equal(calls, 3); assert.deepEqual(delays, [500, 1000]);
});

test('429 respects a capped retry-after and exhausted network failures stop after three attempts', async () => {
  let calls = 0; const delays: number[] = [];
  await assert.rejects(requestJev('test', {}, {}, {
    fetch: async () => { calls++; if (calls === 1) return Response.json({}, { status: 429, headers: { 'retry-after': '120' } }); throw new TypeError('Network'); },
    sleep: async delay => { delays.push(delay); },
  }));
  assert.equal(calls, 3); assert.deepEqual(delays, [5000, 1000]);
});

test('400 and invalid response schemas are not retried', async () => {
  for (const response of [Response.json({}, { status: 400 }), Response.json({})]) {
    let calls = 0;
    await assert.rejects(requestJev('test', {}, {}, { fetch: async () => { calls++; return response; },
      sleep: async () => { throw new Error('No retry permitted'); } }));
    assert.equal(calls, 1);
  }
});

test('dashboard single-attempt policy never repeats a failed paid request automatically', async () => {
  let calls = 0;
  await assert.rejects(requestJev('test', {}, {}, { attempts: 1,
    fetch: async () => { calls++; return Response.json({}, { status: 503 }); },
    sleep: async () => { throw Error('Unexpected automatic retry'); } }));
  assert.equal(calls, 1);
});
