import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoQueueService } from '../src/queue.mongo.service';
import type { MongoDatabaseService } from '../src/database.mongo.service';
import type { InstagramService } from '../src/instagram.service';
import type { JevService } from '../src/jev.service';

test('initial JEV analysis is queued only for a captured profile without an analysis', async () => {
  let hasProfile = false;
  let hasAnalysis = false;
  let hasKey = true;
  let hasInitialAttempt = false;
  const requested: Array<{ kind: string; target: string; origin: string | undefined }> = [];
  const database = {
    collection: (name: string) => ({ findOne: async () => name === 'jobs'
      ? hasInitialAttempt ? { _id: 'prior-attempt' } : null
      : hasProfile ? { _id: 'example' } : null }),
    models: { analyses: { findOne: () => ({ lean: async () => hasAnalysis ? { _id: 'instagram:example' } : null }) } },
  } as unknown as MongoDatabaseService;
  const jev = { keyStatus: async () => ({ configured: hasKey }) } as unknown as JevService;
  const queue = new MongoQueueService(database, {} as InstagramService, jev);
  queue.enqueue = async (kind, target, _limit, origin) => {
    requested.push({ kind, target, origin });
    return { id: 'test', state: 'queued', statusUrl: '/jobs/test', createdAt: '' };
  };

  await queue.enqueueInitialAnalysis('example');
  hasProfile = true;
  hasKey = false;
  await queue.enqueueInitialAnalysis('example');
  hasKey = true;
  hasAnalysis = true;
  await queue.enqueueInitialAnalysis('example');
  assert.equal(requested.length, 0);

  hasAnalysis = false;
  await queue.enqueueInitialAnalysis('example');
  assert.deepEqual(requested, [{ kind: 'analysis', target: 'example', origin: 'initial' }]);

  hasAnalysis = true;
  await queue.enqueueInitialAnalysis('example');
  assert.equal(requested.length, 1);

  hasAnalysis = false;
  hasInitialAttempt = true;
  await queue.enqueueInitialAnalysis('example');
  assert.equal(requested.length, 1);
});

test('an old automatic job cannot replace an analysis, while a card refresh can', async () => {
  let manual = false;
  let jevCalls = 0;
  const results: unknown[] = [];
  const job = { _id: 'test-job', id: 'test-job', kind: 'analysis', target: 'example', attempts: 1,
    max_attempts: 5, state: 'running', request_id: undefined, analysis_origin: undefined };
  const jobs = {
    findOne: async (filter: { analysis_origin?: string }) =>
      filter.analysis_origin === 'manual' && !manual ? null : job,
    findOneAndUpdate: async () => ({ ...job, analysis_origin: manual ? 'manual' : undefined }),
    updateOne: async (_filter: unknown, update: { $set?: { result?: unknown } }) => {
      if (update.$set?.result) results.push(update.$set.result);
    },
  };
  const database = {
    collection: (name: string) => name === 'jobs' ? jobs :
      { findOne: async () => ({ _id: 'example', username: 'example' }) },
    models: { analyses: { findOne: () => ({ lean: async () => ({ _id: 'instagram:example' }) }) } },
  } as unknown as MongoDatabaseService;
  const instagram = { sessionStatus: () => ({ state: 'ready' }) } as unknown as InstagramService;
  const jev = { analyze: async () => { jevCalls++; return { status: 'completed' }; } } as unknown as JevService;
  const queue = new MongoQueueService(database, instagram, jev);

  await queue.processJob('test-job', 'analysis');
  assert.equal(jevCalls, 0);
  assert.deepEqual(results, [{ status: 'already_analyzed' }]);

  manual = true;
  await queue.processJob('test-job', 'analysis');
  assert.equal(jevCalls, 1);
  assert.deepEqual(results[1], { status: 'completed' });
});
