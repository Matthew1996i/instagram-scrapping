import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProfileEventsService } from '../src/profile-events.service';

const matches = (row: any, filter: any): boolean => Object.entries(filter).every(([key, value]: any) => {
  if (key === '$or') return value.some((part: any) => matches(row, part));
  if (value && typeof value === 'object') {
    if ('$exists' in value) return (row[key] !== undefined) === value.$exists;
    if ('$ne' in value) return row[key] !== value.$ne;
  }
  return row[key] === value;
});

const fixture = (registration: any) => {
  const outbox = new Map<string, any>();
  const sent: any[] = [];
  let beforePersist: (() => void) | undefined;
  const cursor = (rows: any[]) => ({ limit: () => ({ toArray: async () => rows }),
    sort: () => ({ limit: () => ({ toArray: async () => rows }) }) });
  const apply = (row: any, change: any) => {
    Object.assign(row, change.$set);
    for (const key of Object.keys(change.$unset ?? {})) delete row[key];
  };
  const registrations = {
    find: (filter: any) => cursor(matches(registration, filter) ? [{ ...registration }] : []),
    updateOne: async (filter: any, change: any) => {
      if (matches(registration, filter)) apply(registration, change);
    },
    updateMany: async (filter: any, change: any) => {
      if (matches(registration, filter)) apply(registration, change);
    },
    deleteOne: async () => { assert.fail('canonical registrations must never be deleted by the relay'); },
  };
  const events = {
    updateOne: async (filter: any, change: any) => {
      beforePersist?.(); beforePersist = undefined;
      const existing = outbox.get(filter._id);
      if (existing) apply(existing, change);
      else outbox.set(filter._id, { _id: filter._id, ...change.$setOnInsert, ...change.$set });
    },
    find: (filter: any) => cursor([...outbox.values()].filter(row => matches(row, filter))),
  };
  const service = new ProfileEventsService({ database: {
    collection: (name: string) => name === 'registered_profiles' ? registrations : events,
  } } as any);
  Object.assign(service, { ready: true, producer: { send: async (message: any) => { sent.push(message); } } });
  return { outbox, sent, relay: () => (service as any).relay(),
    beforePersist: (action: () => void) => { beforePersist = action; } };
};

test('outbox repair retains disabled canonical profiles even for legacy deletion requests', async () => {
  const registration = { _id: 'instagram:alice', username: 'alice', enabled: false,
    initial_mapping_state: 'complete', removal_message_id: 'removed-one', delete_requested: true,
    removal_message_at: '2026-10-13T00:00:00.000Z' };
  const { relay, outbox, sent } = fixture(registration);
  await relay();
  assert.equal(registration._id, 'instagram:alice');
  assert.equal(registration.initial_mapping_state, 'complete');
  assert.equal(outbox.get('removed-one')?.type, 'profile_removed');
  assert.equal(sent.length, 1);
  await relay();
  assert.equal(outbox.size, 1);
  assert.equal(sent.length, 1);
});

test('reactivated shared profiles clear stale removal markers without creating another removal', async () => {
  const registration: any = { _id: 'instagram:alice', username: 'alice', enabled: true,
    initial_mapping_state: 'complete', initial_message_id: 'existing-generation',
    initial_message_consumed_at: '2026-10-12T00:00:00.000Z', removal_message_id: 'stale-removal',
    removal_message_at: '2026-10-12T00:00:00.000Z', delete_requested: true };
  const { relay, outbox } = fixture(registration);
  await relay();
  assert.equal(outbox.size, 0);
  assert.equal(registration.initial_message_id, 'existing-generation');
  assert.equal(registration.removal_message_id, undefined);
  assert.equal(registration.removal_message_at, undefined);
  assert.equal(registration.delete_requested, undefined);
});

test('reactivation racing with a removal outbox repair cannot delete the canonical profile', async () => {
  const registration: any = { _id: 'instagram:alice', username: 'alice', enabled: false,
    removal_message_id: 'old-removal', delete_requested: true };
  const { relay, beforePersist } = fixture(registration);
  beforePersist(() => {
    registration.enabled = true;
    registration.initial_message_id = 'new-generation';
    registration.initial_message_consumed_at = '2026-10-13T00:00:00.000Z';
  });
  await relay();
  assert.equal(registration.enabled, true);
  assert.equal(registration.initial_message_id, 'new-generation');
  await relay();
  assert.equal(registration.removal_message_id, undefined);
});

test('interrupted initial registration writes still repair their durable added event', async () => {
  const registration: any = { _id: 'instagram:alice', username: 'alice', enabled: true,
    created_at: '2026-10-13T00:00:00.000Z', initial_mapping_state: 'pending' };
  const { relay, outbox } = fixture(registration);
  await relay();
  assert.ok(registration.initial_message_id);
  assert.equal(outbox.get(registration.initial_message_id)?.type, 'profile_added');
  assert.equal(outbox.get(registration.initial_message_id)?.username, 'alice');
});
