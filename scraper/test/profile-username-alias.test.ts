import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'playwright';
import { InstagramService } from '../src/instagram.service';
import { adaptiveHttp } from '../src/adaptive-http';
import type { Profile } from '../src/instagram.types';

const username = 'historical_handle', alias = 'current_handle';
const profile: Profile = { username, url: `https://www.instagram.com/${username}/`, title: 'Example',
  description: '', imageUrl: null, links: [], instagramId: '1234',
  profileMappedAt: '2026-10-13T00:00:00.000Z', fetchedAt: '2026-10-13T00:00:00.000Z',
  counts: { followers: 100, following: 20, posts: 1 } };
const fixture = (instagramUsername: string | null = alias) => {
  const saved: Profile[] = [], metrics: any[] = [], checkpoints: any[] = [], sources: string[] = [], events: any[] = [];
  const reads: Array<{ collection: string; filter: any }> = [];
  const database = {
    collection: (name: string) => ({
      findOne: async (filter: any) => {
        reads.push({ collection: name, filter });
        return name === 'registered_profiles' ? { _id: `instagram:${username}`, enabled: true,
          ...(instagramUsername === null ? {} : { instagram_username: instagramUsername }) }
          : name === 'profiles' ? { ...profile, _id: username } : { _id: username, userId: '1234' };
      },
      find: () => ({ toArray: async () => [] }),
      updateOne: async (filter: any, update: any) => { checkpoints.push({ collection: name, filter, update }); },
    }),
    saveProfile: async (snapshot: Profile) => { saved.push(snapshot); },
    saveProfileMetric: async (metric: unknown) => { metrics.push(metric); },
    discoveredLinks: async (name: string) => { assert.equal(name, username); return []; },
    captureLinks: async (_links: unknown, source: string) => { sources.push(source); },
    saveMedia: async () => undefined,
  };
  const service = new InstagramService(database as any, { emit: async (event: any) => { events.push(event); } } as any);
  return { service, saved, metrics, checkpoints, sources, events, reads };
};

test('initial HTTP mapping fetches the current handle but stores snapshots, metrics and progress under the original identity', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'profile-alias-test-'));
  const sessionFile = join(directory, 'fake-session.json');
  const storage = { cookies: [{ name: 'sessionid', value: 'fake-test-session', domain: '.instagram.com', expires: -1 }] };
  const urls: string[] = [];
  const user = { pk: '1234', username: alias, full_name: 'Renamed profile', follower_count: 100, following_count: 20, media_count: 1 };
  const response = (body: string) => ({ status: () => 200, headers: () => ({}), text: async () => body, dispose: async () => undefined });
  const http = {
    storageState: async () => storage,
    get: async (url: string) => {
      urls.push(url);
      return response(new URL(url).pathname === '/' ? '["DTSGInitialData",[],{"token":"dtsg"}]["LSD",[],{"token":"lsd"}]'
        : `<script type="application/json">${JSON.stringify({ user })}</script>`);
    },
    post: async (_url: string, options: any) => {
      assert.deepEqual(JSON.parse(new URLSearchParams(options.data).get('variables')!).id, '1234');
      return response(JSON.stringify({ data: { user } }));
    },
    dispose: async () => undefined,
  };
  t.mock.method(request, 'newContext', async () => http as any);
  t.mock.method(adaptiveHttp, 'run', async (_scope: unknown, run: () => Promise<any>) => run());
  const value = fixture();
  Object.assign(value.service, { loginOptions: [{ sessionFile }], logins: [{}],
    loginStatuses: async () => [{ state: 'authenticated', transport: 'direct', nextRetryAt: null, lastError: null }] });
  try {
    await writeFile(sessionFile, JSON.stringify(storage));
    const result = await value.service.initialProfile(username);
    assert.ok(urls.includes(`https://www.instagram.com/${alias}/`));
    assert.ok(!urls.includes(`https://www.instagram.com/${username}/`));
    assert.equal(result.username, username);
    assert.equal(value.saved[0].username, username);
    assert.equal(value.metrics[0].username, username);
    assert.equal(value.checkpoints[0].filter._id, username);
    assert.equal(value.checkpoints[0].update.$set.userId, '1234');
    assert.ok(value.reads.filter(read => read.collection === 'registered_profiles')
      .every(read => read.filter._id === `instagram:${username}`));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('publication pagination sends the alias but keeps every source, checkpoint and downstream event canonical', async () => {
  const value = fixture();
  const requested: any[] = [];
  Object.assign(value.service, { withSession: async (_priority: string, run: any) => run({ runApi: async (read: any) => read({
    graphql: async (operation: string, variables: any) => {
      requested.push({ operation, variables });
      const more = requested.length === 1;
      return { data: { xdt_api__v1__feed__user_timeline_graphql_connection: {
        edges: [{ node: { media: { code: `existing-post-${requested.length}`, media_type: 1, taken_at: 1 } } }],
        page_info: { has_next_page: more, end_cursor: more ? 'next-page' : null },
      } } };
    },
  }) }) });
  const result = await value.service.profilePosts(username);
  assert.equal(requested[0].operation, 'profile_posts');
  assert.equal(requested.length, 2);
  assert.ok(requested.every(page => page.variables.username === alias));
  assert.equal(requested[1].variables.after, 'next-page');
  assert.equal(result.username, username);
  assert.deepEqual(value.sources, [`profile:${username}`, `profile:${username}`]);
  assert.equal(value.saved[0].username, username);
  assert.equal(value.checkpoints[0].filter._id, username);
  assert.ok(value.events.every(event => event.username === username));
});

test('profiles without aliases retain their original external handle and reject invalid stored aliases before collection', async () => {
  const legacy = fixture(null);
  let requested: string | undefined;
  Object.assign(legacy.service, { withSession: async (_priority: string, run: any) => run({ runApi: async (read: any) => read({
    graphql: async (_operation: string, variables: any) => {
      requested = variables.username;
      return { data: { xdt_api__v1__feed__user_timeline_graphql_connection: { edges: [],
        page_info: { has_next_page: false } } } };
    },
  }) }) });
  await legacy.service.profilePosts(username);
  assert.equal(requested, username);
  const invalid = fixture('invalid/path');
  await assert.rejects(invalid.service.initialProfile(username), /Invalid Instagram username/);
  await assert.rejects(invalid.service.profilePosts(username), /Invalid Instagram username/);
  assert.equal(invalid.saved.length, 0);
});
