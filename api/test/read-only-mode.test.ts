import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readOnlyMode, requireWritable } from '../src/read-only-mode';
import { ProfileEventsService } from '../src/profile-events.service';

test('read-only mode rejects mutations and prevents the event relay from starting', async () => {
  const previous = process.env.API_READ_ONLY;
  process.env.API_READ_ONLY = 'true';
  try {
    assert.equal(readOnlyMode(), true);
    assert.throws(() => requireWritable(), /somente leitura/);
    const events = new ProfileEventsService({} as never);
    events.onApplicationBootstrap();
    await events.flush();
    await assert.rejects(events.persist({ messageId: 'test', username: 'test', type: 'profile_added', createdAt: new Date().toISOString() }), /somente leitura/);
  } finally { if (previous === undefined) delete process.env.API_READ_ONLY; else process.env.API_READ_ONLY = previous; }
});

test('normal local development keeps its existing write behavior', () => {
  const previous = process.env.API_READ_ONLY;
  delete process.env.API_READ_ONLY;
  try { assert.equal(readOnlyMode(), false); assert.doesNotThrow(requireWritable); }
  finally { if (previous !== undefined) process.env.API_READ_ONLY = previous; }
});
