import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProfileTurnQueue } from '../src/profile-turn-queue';

test('one login alternates waiting profiles without overlapping browser operations', async () => {
  const turns = new ProfileTurnQueue();
  const order: string[] = [];
  let release!: () => void;
  const first = turns.add('dr', 'collection', async () => {
    order.push('dr:first');
    await new Promise<void>(resolve => { release = resolve; });
  });
  await new Promise<void>(resolve => setImmediate(resolve));
  const jobs = [
    turns.add('dr', 'collection', async () => { order.push('dr:second'); }),
    turns.add('dr', 'collection', async () => { order.push('dr:third'); }),
    turns.add('ipr', 'collection', async () => { order.push('ipr:first'); }),
    turns.add('santos', 'collection', async () => { order.push('santos:first'); }),
  ];
  release();
  await Promise.all([first, ...jobs]);
  assert.deepEqual(order, ['dr:first', 'ipr:first', 'santos:first', 'dr:second', 'dr:third']);
});

test('a due follower metric runs before queued publication tasks', async () => {
  const turns = new ProfileTurnQueue();
  const order: string[] = [];
  let release!: () => void;
  const first = turns.add('dr', 'collection', async () => {
    await new Promise<void>(resolve => { release = resolve; });
  });
  await new Promise<void>(resolve => setImmediate(resolve));
  const collection = turns.add('ipr', 'collection', async () => { order.push('post'); });
  const metric = turns.add('santos', 'metrics', async () => { order.push('followers'); });
  release();
  await Promise.all([first, collection, metric]);
  assert.deepEqual(order, ['followers', 'post']);
});
