import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoDatabaseService } from '../src/database.mongo.service';

function fixture() {
  const rows = new Map<string, any>(); const writes: string[] = [];
  const db = { collection: (name: string) => ({
    findOne: async (filter: any) => rows.get(`${name}:${filter._id}`) ?? null,
    updateOne: async (filter: any, update: any) => {
      writes.push(name);
      const key = `${name}:${filter._id ?? update.$setOnInsert?._id}`;
      rows.set(key, { ...rows.get(key), ...update.$setOnInsert, ...update.$set });
    },
  }) };
  const create = () => {
    const service = new MongoDatabaseService();
    Object.defineProperty(service, 'database', { get: () => db });
    return service as any;
  };
  return { create, rows, writes };
}

test('browser checkpoint survives a service restart and skips identical projection receipts', async () => {
  const f = fixture();
  const event = { id: 'one', kind: 'feed', source: 'feed', capturedAt: '2026-10-04T01:00:00Z', payload: [] };
  await f.create().commitCapture(event);
  assert.equal(f.writes.filter(x => x === 'capture_receipts').length, 1);
  await f.create().commitCapture({ ...event, id: 'two', capturedAt: '2026-10-04T02:00:00Z' });
  assert.equal(f.writes.filter(x => x === 'capture_receipts').length, 1);
  const checkpoint = f.rows.get('browser_checkpoints:feed:feed');
  assert.deepEqual(checkpoint.snapshot, []);
  assert.equal(checkpoint.committedAt, event.capturedAt);
  assert.equal(checkpoint.lastSeenAt, '2026-10-04T02:00:00Z');
});

test('failed page projection never advances the committed browser checkpoint', async () => {
  const f = fixture();
  await assert.rejects(f.create().commitCapture({ id: 'bad', kind: 'profile', source: 'profile:alice',
    capturedAt: '2026-10-04T01:00:00Z', payload: { username: 'alice' } }));
  assert.equal(f.rows.size, 0);
});
