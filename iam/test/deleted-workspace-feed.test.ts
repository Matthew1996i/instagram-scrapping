import test from 'node:test';
import assert from 'node:assert/strict';
import { identityHandler } from '../src/http';
import { WorkspaceService } from '../src/workspaces';
import { IdentityError } from '../src/identity';

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const time = '2026-10-13T03:00:00.000Z';
const matches = (row: any, filter: any): boolean => Object.entries(filter).every(([key, value]: any) => {
  if (key === '$or') return value.some((part: any) => matches(row, part));
  if (value instanceof Date) return row[key] instanceof Date && row[key].getTime() === value.getTime();
  if (value && typeof value === 'object') {
    if ('$type' in value) return row[key] instanceof Date;
    if ('$gt' in value) return row[key] > value.$gt;
  }
  return row[key] === value;
});
const workspaceFixture = () => {
  const indexes: unknown[] = [];
  const rows = Array.from({ length: 103 }, (_, index) => ({ _id: id(index + 1), deletedAt: new Date(time),
    name: 'Private workspace name', ownerId: 'private-owner-id' }));
  const service = new WorkspaceService({ collection: (name: string) => ({
    createIndex: async (value: unknown) => { indexes.push({ name, value }); },
    updateMany: async () => ({}),
    find: (filter: any, options: any) => {
      assert.deepEqual(options.projection, { _id: 1, deletedAt: 1 });
      return { sort: (order: any) => {
        assert.deepEqual(order, { deletedAt: 1, _id: 1 });
        return { limit: (limit: number) => ({ toArray: async () => rows.filter(row => matches(row, filter))
          .sort((left, right) => left.deletedAt.getTime() - right.deletedAt.getTime() || left._id.localeCompare(right._id)).slice(0, limit) }) };
      } };
    },
  }) } as any);
  return { service, indexes, rows };
};

test('private deleted workspace feed is bounded, ordered, resumable and excludes account data', async () => {
  const { service, rows } = workspaceFixture();
  rows.push({ _id: id(104), deletedAt: undefined as any, name: 'active', ownerId: 'owner' });
  const first = await service.deletedWorkspaces();
  assert.equal(first.workspaces.length, 100);
  assert.equal(first.limit, 100);
  assert.deepEqual(first.workspaces[0], { id: id(1), deletedAt: time });
  assert.deepEqual(Object.keys(first.workspaces[0]).sort(), ['deletedAt', 'id']);
  const second = await service.deletedWorkspaces(time, id(100));
  assert.deepEqual(second.workspaces.map(row => row.id), [id(101), id(102), id(103)]);
});

test('feed validates both cursor values and creates the compound deletion index', async () => {
  const { service, indexes } = workspaceFixture();
  await service.initialize();
  assert.ok(indexes.some((index: any) => index.name === 'workspaces' && index.value.deletedAt === 1 && index.value._id === 1));
  for (const cursor of [[time, undefined], [undefined, id(1)], ['not-a-date', id(1)],
    ['2026-02-30T03:00:00.000Z', id(1)], [time, 'invalid']] as const)
    await assert.rejects(service.deletedWorkspaces(cursor[0], cursor[1]), (error: unknown) => error instanceof IdentityError && error.status === 400);
});

test('internal feed requires its service key rather than a user login or public API key', async () => {
  const previous = process.env.IAM_SERVICE_KEY;
  let called = 0;
  const workspaces = { deletedWorkspaces: async (afterTime: string, afterId: string) => {
    called++; return { workspaces: [{ id: afterId, deletedAt: afterTime }], limit: 100 };
  } };
  const handler = identityHandler({ limit: async () => undefined,
    authenticate: () => { assert.fail('internal calls must not use a user session'); } } as any,
  async () => true, workspaces as any);
  const invoke = async (key?: string) => {
    let body: any;
    const response = { statusCode: 200, setHeader: () => undefined,
      end: (value: string) => { body = JSON.parse(value); } };
    await handler({ method: 'GET', url: `/internal/workspaces/deleted?afterTime=${time}&afterId=${id(1)}`,
      headers: key === undefined ? {} : { 'x-internal-key': key }, socket: { remoteAddress: '127.0.0.1' } } as any, response as any);
    return { status: response.statusCode, body };
  };
  try {
    delete process.env.IAM_SERVICE_KEY;
    assert.equal((await invoke('any-value')).status, 503);
    process.env.IAM_SERVICE_KEY = 'test-service-only-key';
    assert.equal((await invoke()).status, 403);
    assert.equal((await invoke('wrong-key')).status, 403);
    const valid = await invoke('test-service-only-key');
    assert.equal(valid.status, 200);
    assert.equal(valid.body.workspaces[0].id, id(1));
    assert.equal(called, 1);
  } finally { if (previous === undefined) delete process.env.IAM_SERVICE_KEY; else process.env.IAM_SERVICE_KEY = previous; }
});
