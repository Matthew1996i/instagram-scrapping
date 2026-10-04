import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relative, isAbsolute } from 'node:path';
import { configuredLogins, LoginRotation } from '../src/instagram-logins';
import { InstagramService } from '../src/instagram.service';

const ready = { state: 'authenticated', nextRetryAt: null, lastError: null };
test('comma-separated credentials are paired and sessions remain isolated', () => {
  const options = configuredLogins({ EMAIL: 'first@example.invalid, second@example.invalid', SENHA: 'one,two',
    SESSION_FILE: '/tmp/test-login.json', AUTOMATION_PROFILE_DIR: '/tmp/test-browser' });
  assert.deepEqual(options.map(option => [option.email, option.password]), [
    ['first@example.invalid', 'one'], ['second@example.invalid', 'two'],
  ]);
  assert.equal(options[0].sessionFile, '/tmp/test-login.json');
  assert.notEqual(options[1].sessionFile, options[0].sessionFile);
  assert.notEqual(options[1].profileDir, options[0].profileDir);
  const child = relative(options[0].profileDir, options[1].profileDir);
  assert.ok(child && !child.startsWith('..') && !isAbsolute(child), 'additional accounts must remain inside the mounted volume');
  assert.equal(options[1].sessionFile.includes('second@'), false);
});

test('malformed credential lists fail without revealing their values', () => {
  for (const env of [{ EMAIL: 'private1,private2', SENHA: 'secret' },
    { EMAIL: 'private1,private2', SENHA: 'secret,' }, { EMAIL: 'same,SAME', SENHA: 'secret1,secret2' }]) {
    assert.throws(() => configuredLogins(env), error => {
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message, /private|secret/);
      return true;
    });
  }
});

test('rotation alternates available logins and skips paused or blocked ones', () => {
  const rotation = new LoginRotation();
  assert.deepEqual([1, 2, 3, 4].map(() => rotation.choose([ready, ready], 'collection')), [0, 1, 0, 1]);
  const cooldown = { ...ready, state: 'cooldown', nextRetryAt: new Date(Date.now()+60000).toISOString() };
  assert.equal(rotation.choose([cooldown, ready], 'collection'), 1);
  assert.equal(rotation.choose([ready, { ...ready, state: 'blocked' }], 'collection'), 0);
});

test('recovery admits metrics only; all-paused returns the earliest deadline', () => {
  const rotation = new LoginRotation();
  const recovering = { ...ready, state: 'recovering' };
  assert.equal(rotation.choose([recovering], 'metrics'), 0);
  assert.throws(() => rotation.choose([recovering], 'collection'));
  const now = Date.now(), soon = new Date(now+30000).toISOString();
  assert.throws(() => rotation.choose([
    { ...ready, state: 'cooldown', nextRetryAt: new Date(now+60000).toISOString() },
    { ...ready, state: 'cooldown', nextRetryAt: soon },
  ], 'metrics'), (error: any) => error.getResponse().nextRetryAt === soon);
});

test('each task retains its assigned login across multiple operations', async () => {
  const service = new InstagramService({} as any);
  const logins = [0, 1].map(index => ({ session: { index } }));
  Object.assign(service, { logins, loginStatuses: async () => [ready, ready] });
  const assigned: number[][] = [];
  const task = () => service.runForAccount('profile', async () => {
    const first = await (service as any).withSession('collection', async (session: any) => session.index);
    await new Promise(resolve => setImmediate(resolve));
    const second = await (service as any).withSession('metrics', async (session: any) => session.index);
    assigned.push([first, second]);
  });
  await Promise.all([task(), task()]);
  assert.deepEqual(assigned.sort(), [[0, 0], [1, 1]]);
});

test('rotation admits expired cooldowns while retaining future pauses and blocked accounts', () => {
  const rotation = new LoginRotation();
  const now = Date.parse('2026-10-04T05:00:00Z');
  assert.equal(rotation.choose([{ state: 'cooldown', nextRetryAt: '2026-10-04T04:00:00Z', lastError: 'instagram_request_failed' }], 'collection', now), 0);
  assert.throws(() => rotation.choose([{ state: 'cooldown', nextRetryAt: '2026-10-04T06:00:00Z', lastError: null }], 'collection', now));
  assert.throws(() => rotation.choose([{ state: 'blocked', nextRetryAt: '2026-10-04T04:00:00Z', lastError: null }], 'collection', now));
});
