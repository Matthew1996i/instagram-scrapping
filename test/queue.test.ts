import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobParameters, QueueService } from '../src/queue.service';
import type { DatabaseService } from '../src/database.service';
import type { InstagramService } from '../src/instagram.service';

test('validates jobs before acceptance and produces deterministic deduplication keys', () => {
  assert.deepEqual(jobParameters('profile', 'nasa', '30'), { kind: 'profile', target: 'nasa', limit: 30, key: 'profile:nasa' });
  assert.equal(jobParameters('feed', 'ignored').target, '');
  assert.throws(() => jobParameters('profile', '../login'));
  assert.throws(() => jobParameters('post', 'ABC?url=http://localhost'));
  assert.equal(jobParameters('comments', 'ABC', '1000').limit,1000);
  assert.throws(() => jobParameters('comments', 'ABC', '1001'));
  assert.throws(() => jobParameters('feed', '', 'NaN'));
});

test('cooldown leaves jobs persisted without claiming or consuming attempts', async () => {
  let claims = 0;
  const database = { collection: () => ({ findOne: async () => null,
    findOneAndUpdate: async () => { claims++; throw new Error('must not claim'); } }) } as unknown as DatabaseService;
  const instagram = { readSessionStatus: async () => ({state:'cooldown',nextRetryAt:new Date(Date.now()+60_000).toISOString()}) } as unknown as InstagramService;
  await new QueueService(database,instagram).processJob('waiting-job');
  assert.equal(claims,0);
});
