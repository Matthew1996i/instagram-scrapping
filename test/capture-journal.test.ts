import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CaptureJournal, type CaptureEvent } from '../src/capture-journal';

test('a slow account does not hold other captures and replay does not duplicate in-flight files', { timeout: 3000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-journal-parallel-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let release!: () => void;
  let started!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const firstStarted = new Promise<void>(resolve => { started = resolve; });
  t.after(() => release());
  const commits: string[] = [];
  const journal = new CaptureJournal(directory, async event => {
    const name = String(event.payload);
    if (name === 'alice-1') { started(); await held; }
    commits.push(name);
  }, source => source);
  const first = journal.save('profile', 'profile:alice', 'alice-1');
  await firstStarted;
  const second = journal.save('profile', 'profile:alice', 'alice-2');
  assert.equal(await journal.replay(), 0);
  await journal.save('profile', 'profile:bob', 'bob-1');
  assert.deepEqual(commits, ['bob-1']);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(commits, ['bob-1', 'alice-1', 'alice-2']);
  assert.equal(await journal.replay(), 0);
});

test('retains captured posts on DB failure and recovers them after a process restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-journal-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const journal = new CaptureJournal(directory, async () => { throw new Error('db down'); });
  const posts = [{ shortcode: 'ABC123', type: 'post', url: 'https://www.instagram.com/p/ABC123/' }];
  await assert.rejects(journal.save('links', 'profile:test', posts));
  assert.equal((await readdir(directory)).length, 1);
  const recovered: CaptureEvent[] = [];
  const restarted = new CaptureJournal(directory, async (event) => { recovered.push(event); });
  assert.equal(await restarted.replay(), 1);
  assert.deepEqual(recovered[0].payload, posts);
  assert.equal((await readdir(directory)).length, 0);
  assert.equal(await restarted.replay(), 0);
});

test('recovers a fully written temporary capture and preserves incomplete files for inspection', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-journal-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const event: CaptureEvent = { id: randomUUID(), kind: 'links', source: 'feed', capturedAt: new Date().toISOString(), payload: [] };
  await writeFile(join(directory, `${event.id}.json.tmp`), JSON.stringify(event));
  await writeFile(join(directory, `${randomUUID()}.json.tmp`), '{');
  const journal = new CaptureJournal(directory, async () => undefined);
  assert.equal(await journal.replay(), 1);
  assert.equal((await readdir(directory)).length, 1);
});
