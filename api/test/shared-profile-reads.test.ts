import test from 'node:test';
import assert from 'node:assert/strict';
import { MonitoringReadService } from '../src/monitoring-read.service';
import { IdentityGuard } from '../src/identity.guard';
import { profileRegistrationView, type WorkspaceAccess } from '../src/workspace-access';
import type { RegisteredProfileRecord, ProfileSubscriptionRecord } from '../src/mongoose-models';

const global = { _id: 'instagram:alice', username: 'alice', source: 'instagram', enabled: true,
  owner_id: 'original-owner', workspace_id: 'original-workspace', created_by: 'original-user',
  next_run_at: '2026-10-14T12:00:00Z', updated_at: '2026-10-13T12:00:00Z', initial_mapping_state: 'complete',
  initial_message_id: 'private-generation', active_workspace_ids: ['first', 'second'] } as RegisteredProfileRecord;
const links: ProfileSubscriptionRecord[] = ['first', 'second'].map((workspace_id, index) => ({
  _id: `${workspace_id}:instagram:alice`, username: 'alice', source: 'instagram', workspace_id,
  owner_id: `${workspace_id}-owner`, created_by: `${workspace_id}-user`, enabled: index === 0,
  created_at: '2026-10-13T13:00:00Z', updated_at: '2026-10-13T14:00:00Z', instagram_username: `${workspace_id}.alice`,
}));
const access = (id: string, profiles: string[] | null = null): WorkspaceAccess => ({ id, name: id,
  ownerId: `${id}-owner`, grants: [{ permissions: ['profiles:view'], profiles }] });
const matches = (row: Record<string, any>, filter: Record<string, any>): boolean => Object.entries(filter).every(([key, value]) => {
  if (key === '$and') return value.every((item: Record<string, any>) => matches(row, item));
  if (key === '$or') return value.some((item: Record<string, any>) => matches(row, item));
  if (value && typeof value === 'object' && '$ne' in value) return row[key] !== value.$ne;
  if (value && typeof value === 'object' && '$exists' in value) return (row[key] !== undefined) === value.$exists;
  if (value && typeof value === 'object' && '$in' in value) return value.$in.includes(row[key]);
  return row[key] === value;
});
const query = <T>(value: T) => {
  const result = { lean: async () => value, sort: (_?: unknown) => result, limit: (_?: unknown) => result };
  return result;
};
const model = (rows: Record<string, any>[]) => ({
  find: (filter: Record<string, any> = {}) => query(rows.filter(row => matches(row, filter))),
  findOne: (filter: Record<string, any>) => query(rows.find(row => matches(row, filter)) ?? null),
});
const database = () => ({ models: {
  registrations: model([global]), subscriptions: model(links), analyses: model([]), posts: model([]),
  profiles: model([{ _id: 'alice', username: 'alice', fullName: 'Alice', counts: { followers: 500 } }]),
  metrics: model([{ username: 'alice', capturedAt: '2026-10-13T10:00:00Z', followers: 500, following: 10, posts: 30 }]),
}, collection: () => ({ find: () => ({ toArray: async () => [] }) }) });

test('shared profile lists reuse canonical schedule and data while retaining local enable state and display name', async () => {
  const service = new MonitoringReadService(database() as never);
  const [first] = await service.registeredProfiles(access('first'));
  const [second] = await service.registeredProfiles(access('second'));
  assert.equal(first.next_run_at, second.next_run_at);
  assert.equal(first.initial_mapping_state, 'complete');
  assert.equal(first.instagram_username, 'first.alice');
  assert.equal(second.instagram_username, 'second.alice');
  assert.equal(first.enabled, true);
  assert.equal(second.enabled, false);
  assert.deepEqual(first.snapshot, second.snapshot);
  assert.equal(first.snapshot?.counts.followers, 500);
  assert.deepEqual(await service.registeredProfiles(access('unrelated')), []);
  assert.deepEqual(await service.registeredProfiles(access('first', ['bob'])), []);
});

test('shared metadata cache keeps subscription fields private to the requesting workspace', async () => {
  const previous = process.env.API_READ_ONLY;
  process.env.API_READ_ONLY = 'true';
  try {
    const service = new MonitoringReadService(database() as never);
    const first = await service.registeredProfile('alice', true, undefined, false, access('first'));
    const second = await service.registeredProfile('alice', true, undefined, false, access('second'));
    assert.equal(first.registration.instagram_username, 'first.alice');
    assert.equal(second.registration.instagram_username, 'second.alice');
    assert.equal(second.registration.enabled, false);
    assert.deepEqual(first.history, second.history);
    await assert.rejects(service.registeredProfile('alice', true, undefined, false, access('unrelated')), { status: 404 });
    await assert.rejects(service.registeredProfile('alice', true, undefined, false, access('first', ['bob'])), { status: 404 });
    for (const key of ['owner_id', 'workspace_id', 'created_by', 'active_workspace_ids', 'initial_message_id']) {
      assert.equal(Object.hasOwn(first.registration, key), false);
      assert.equal(Object.hasOwn(second.registration, key), false);
    }
  } finally {
    if (previous === undefined) delete process.env.API_READ_ONLY; else process.env.API_READ_ONLY = previous;
  }
});

test('public registration view does not spread canonical owner metadata or another subscription', () => {
  assert.deepEqual(profileRegistrationView(global, links[1]), {
    _id: 'second:instagram:alice', username: 'alice', source: 'instagram', enabled: false,
    next_run_at: global.next_run_at, updated_at: links[1].updated_at, created_at: links[1].created_at,
    instagram_username: 'second.alice', initial_mapping_state: 'complete',
    initial_mapping_completed_at: undefined, initial_mapping_retry_at: undefined,
  });
});

test('profile access follows the local subscription and IAM scope, independently of the original canonical owner', async () => {
  const guard = new IdentityGuard({ collection: (name: string) => ({ findOne: async (filter: Record<string, any>) =>
    (name === 'profile_subscriptions' ? links : [global]).find(row => matches(row, filter)) ?? null }) } as never);
  const identity = (workspace: WorkspaceAccess) => ({ id: `${workspace.id}-user`, email: 'reader@example.test', name: 'Reader', workspace });
  await guard.requireProfile(identity(access('first')), 'alice');
  await guard.requireProfile(identity(access('second')), 'alice');
  await assert.rejects(guard.requireProfile(identity(access('unrelated')), 'alice'), { status: 404 });
  await assert.rejects(guard.requireProfile(identity(access('first', ['bob'])), 'alice'), { status: 404 });
  await assert.rejects(guard.requireProfile(identity(access('second')), 'alice', 'profiles:delete'), { status: 404 });
});
