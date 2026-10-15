import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryObserver } from '@tanstack/react-query';
import { checkedActionResult, createQueryClient, invalidateDomains, queryKeys } from '../src/core/query/query-client';

test('concurrent reads share one request and subscribers receive the result', async () => {
  const client = createQueryClient();
  let requests = 0;
  let finish!: (value: string) => void;
  const response = new Promise<string>(resolve => { finish = resolve; });
  const options = { queryKey: queryKeys.resource('user-a:workspace-a', 'brand', ['periods', 'configuration-a']), queryFn: () => { requests++; return response; } };
  const first = client.fetchQuery(options), second = client.fetchQuery(options);
  assert.equal(requests, 1);
  finish('completed');
  assert.deepEqual(await Promise.all([first, second]), ['completed', 'completed']);
  assert.equal(client.getQueryData(options.queryKey), 'completed');
  client.clear();
});

test('domain invalidation refreshes active data without invalidating another workspace or resource', async () => {
  const client = createQueryClient(), scope = 'user-a:workspace-a:permissions-a';
  const target = queryKeys.resource(scope, 'profiles', ['list']);
  const unrelated = queryKeys.resource(scope, 'brand', ['configurations']);
  const otherScope = queryKeys.resource('user-a:workspace-b:permissions-b', 'profiles', ['list']);
  client.setQueryData(target, ['old-profile']); client.setQueryData(unrelated, ['brand']); client.setQueryData(otherScope, ['foreign-profile']);
  let requests = 0;
  const observed: string[][] = [];
  const observer = new QueryObserver(client, { queryKey: target, queryFn: async () => { requests++; return ['new-profile']; } });
  const unsubscribe = observer.subscribe(result => { if (result.data) observed.push(result.data); });
  await invalidateDomains(client, scope, ['profiles']);
  assert.equal(requests, 1);
  assert.deepEqual(client.getQueryData(target), ['new-profile']);
  assert.ok(observed.some(profiles => profiles.includes('new-profile')));
  assert.equal(client.getQueryState(unrelated)?.isInvalidated, false);
  assert.equal(client.getQueryState(otherScope)?.isInvalidated, false);
  assert.deepEqual(client.getQueryData(otherScope), ['foreign-profile']);
  unsubscribe(); client.clear();
});

test('returned mutation errors do not invalidate data, while successful writes invalidate their domains', async () => {
  const client = createQueryClient(), scope = 'owner:workspace';
  const key = queryKeys.resource(scope, 'brand', ['configurations']);
  client.setQueryData(key, ['preserved']);
  const failed = client.getMutationCache().build(client, {
    mutationFn: async () => checkedActionResult({ error: 'Permission denied' }),
    onSuccess: () => invalidateDomains(client, scope, ['brand']),
  });
  await assert.rejects(failed.execute(undefined), /Permission denied/);
  assert.equal(client.getQueryState(key)?.isInvalidated, false);
  const success = client.getMutationCache().build(client, {
    mutationFn: async () => checkedActionResult({ message: 'Saved' }),
    onSuccess: () => invalidateDomains(client, scope, ['brand']),
  });
  await success.execute(undefined);
  assert.equal(client.getQueryState(key)?.isInvalidated, true);
  client.clear();
});

test('cancelled responses cannot restore cached data after a session or workspace change', async () => {
  const client = createQueryClient();
  let finish!: (value: string[]) => void;
  const response = new Promise<string[]>(resolve => { finish = resolve; });
  const key = queryKeys.resource('previous-user:previous-workspace', 'profiles', ['list']);
  const pending = client.fetchQuery({ queryKey: key, queryFn: () => response }).catch(() => null);
  await client.cancelQueries(); client.clear();
  finish(['previous-user-data']); await pending;
  assert.equal(client.getQueryData(key), undefined);
  assert.equal(client.getQueryCache().getAll().length, 0);
});
