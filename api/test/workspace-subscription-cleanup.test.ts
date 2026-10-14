import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkspaceSubscriptionCleanupService } from '../src/workspace-subscription-cleanup.service';

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const time = '2026-10-13T03:00:00.000Z';
const rows = [1, 2, 3].map(value => ({ id: id(value), deletedAt: time }));
const fixture = () => {
  let stored: any;
  const order: string[] = [], requests: URL[] = [];
  const fences = new Map<string, any>();
  let failRelease = '', failHttp = false, failFence = false, malformed: unknown, concurrentAdvance = false;
  const settings = {
    findOne: async () => stored ? { ...stored } : null,
    updateOne: async (filter: any, change: any) => {
      if (concurrentAdvance) { stored = { afterTime: time, afterId: id(99) }; concurrentAdvance = false; }
      const matches = ['afterTime', 'afterId'].every(key => typeof filter[key] === 'object'
        ? stored?.[key] === undefined : stored?.[key] === filter[key]);
      if (!matches) throw Object.assign(new Error('Concurrent cursor advance'), { code: 11000 });
      order.push(`cursor:${change.$set.afterId}`);
      const existed = Boolean(stored); stored = { ...change.$set };
      return { matchedCount: existed ? 1 : 0, upsertedCount: existed ? 0 : 1 };
    },
  };
  const markers = {
    updateOne: async (filter: any, change: any) => {
      if (change.$setOnInsert) {
        order.push(`fence:${filter._id}`);
        if (failFence) throw new Error('Cannot persist deletion fence');
        if (!fences.has(filter._id)) fences.set(filter._id, { _id: filter._id, ...change.$setOnInsert });
      } else {
        order.push(`swept:${filter._id}`);
        Object.assign(fences.get(filter._id), change.$set);
      }
      return { matchedCount: 1 };
    },
    find: (filter: any) => {
      const entries = [...fences.values()].filter(row => row.lastSweptAt <= filter.lastSweptAt.$lte);
      const cursor = { sort: () => cursor, limit: () => cursor,
        [Symbol.asyncIterator]: async function* () { yield* entries; } };
      return cursor;
    },
  };
  const store = { database: { collection: (name: string) => {
    if (name === 'settings') return settings;
    assert.equal(name, 'deleted_workspace_subscriptions'); return markers;
  } } };
  const subscriptions = { releaseWorkspace: async (workspaceId: string) => {
    assert.ok(fences.has(workspaceId), 'Deletion fence must be durable before sweeping subscriptions');
    order.push(`release:${workspaceId}`);
    if (workspaceId === failRelease) throw new Error('Database unavailable');
  } };
  const service = () => new WorkspaceSubscriptionCleanupService(store as any, subscriptions as any);
  const fetcher: typeof fetch = async (input, options) => {
    const url = new URL(String(input)); requests.push(url);
    assert.equal((options?.headers as any)['x-internal-key'], 'test-cleanup-key');
    assert.equal(options?.redirect, 'error');
    assert.ok(options?.signal instanceof AbortSignal);
    const after = url.searchParams.get('afterId');
    return new Response(JSON.stringify(malformed ?? { workspaces: rows.filter(row => !after || row.id > after), limit: 100 }),
      { status: failHttp ? 503 : 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { service, fetcher, order, requests, fences, cursor: () => stored,
    failRelease: (value: string) => { failRelease = value; }, failHttp: () => { failHttp = true; },
    malformed: (value: unknown) => { malformed = value; }, concurrentAdvance: () => { concurrentAdvance = true; },
    failFence: () => { failFence = true; } };
};
const environment = async (run: () => Promise<void>, fetcher: typeof fetch) => {
  const oldFetch = globalThis.fetch;
  const previous = { key: process.env.IAM_SERVICE_KEY, fallback: process.env.API_KEY, readonly: process.env.API_READ_ONLY };
  process.env.IAM_SERVICE_KEY = 'test-cleanup-key'; delete process.env.API_READ_ONLY;
  globalThis.fetch = fetcher;
  try { await run(); }
  finally {
    globalThis.fetch = oldFetch;
    for (const [key, value] of Object.entries({ IAM_SERVICE_KEY: previous.key, API_KEY: previous.fallback, API_READ_ONLY: previous.readonly }))
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
};

test('deleted workspace cleanup releases all links before persisting each stable cursor', async () => {
  const value = fixture();
  await environment(async () => {
    await value.service().flush();
    assert.deepEqual(value.order, rows.flatMap(row => [`fence:${row.id}`, `release:${row.id}`, `swept:${row.id}`, `cursor:${row.id}`]));
    assert.equal(value.cursor().afterId, id(3));
    assert.equal(value.requests[0].pathname, '/internal/workspaces/deleted');
  }, value.fetcher);
});

test('restart resumes after the last fully released workspace when a later release fails', async () => {
  const value = fixture();
  await environment(async () => {
    value.failRelease(id(2));
    await value.service().flush();
    assert.equal(value.cursor().afterId, id(1));
    value.failRelease('');
    await value.service().flush();
    assert.equal(value.requests[1].searchParams.get('afterId'), id(1));
    assert.equal(value.requests[1].searchParams.get('afterTime'), time);
    assert.equal(value.cursor().afterId, id(3));
    assert.equal(value.order.filter(action => action === `release:${id(1)}`).length, 1);
  }, value.fetcher);
});

test('read-only API instances perform no feed request or cleanup writes', async () => {
  const value = fixture();
  await environment(async () => {
    process.env.API_READ_ONLY = 'true';
    const service = value.service(); service.onApplicationBootstrap();
    await service.flush(); await service.onApplicationShutdown();
    assert.equal(value.requests.length, 0);
    assert.equal(value.order.length, 0);
    assert.equal(value.cursor(), undefined);
  }, value.fetcher);
});

test('unavailable or malformed feeds defer without releasing links or advancing the cursor', async () => {
  for (const invalid of ['http', { workspaces: [{ id: 'bad', deletedAt: time }], limit: 100 },
    { workspaces: [rows[1], rows[0]], limit: 100 }, { workspaces: rows, limit: 1000 }]) {
    const value = fixture();
    await environment(async () => {
      if (invalid === 'http') value.failHttp(); else value.malformed(invalid);
      await value.service().flush();
      assert.deepEqual(value.order, []);
      assert.equal(value.cursor(), undefined);
    }, value.fetcher);
  }
});

test('a slower replica cannot regress a cursor already advanced by another API instance', async () => {
  const value = fixture();
  await environment(async () => {
    value.concurrentAdvance();
    await value.service().flush();
    assert.equal(value.cursor().afterId, id(99));
    assert.deepEqual(value.order, [`fence:${id(1)}`, `release:${id(1)}`, `swept:${id(1)}`]);
  }, value.fetcher);
});

test('permanent workspace fences are swept again after the feed cursor advances', async () => {
  const value = fixture();
  await environment(async () => {
    await value.service().flush();
    value.fences.get(id(1)).lastSweptAt = new Date(0).toISOString();
    await value.service().flush();
    assert.equal(value.requests[1].searchParams.get('afterId'), id(3));
    assert.equal(value.order.filter(action => action === `release:${id(1)}`).length, 2);
    assert.equal(value.fences.size, 3);
    assert.notEqual(value.fences.get(id(1)).lastSweptAt, new Date(0).toISOString());
  }, value.fetcher);
});

test('failure to persist the deletion fence prevents sweeping or advancing the feed cursor', async () => {
  const value = fixture();
  await environment(async () => {
    value.failFence();
    await value.service().flush();
    assert.deepEqual(value.order, [`fence:${id(1)}`]);
    assert.equal(value.cursor(), undefined);
    assert.equal(value.fences.size, 0);
  }, value.fetcher);
});

test('API key fallback is accepted and missing internal credentials make no request', async () => {
  const value = fixture();
  await environment(async () => {
    delete process.env.IAM_SERVICE_KEY;
    process.env.API_KEY = 'test-cleanup-key';
    await value.service().flush();
    assert.equal(value.requests.length, 1);
    delete process.env.API_KEY;
    await value.service().flush();
    assert.equal(value.requests.length, 1);
  }, value.fetcher);
});
