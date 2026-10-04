import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateBrowserProfile } from '../src/browser-profile-storage';

test('legacy profiles migrate atomically into the volume and never replace newer profiles', async t => {
  const root = await mkdtemp(join(tmpdir(), 'profile-migration-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const legacy = join(root, 'old'), target = join(root, 'volume/accounts/second');
  await mkdir(legacy);
  await writeFile(join(legacy, 'Preferences'), 'old-device');
  await migrateBrowserProfile(target, legacy);
  assert.equal(await readFile(join(target, 'Preferences'), 'utf8'), 'old-device');
  assert.equal(await readFile(join(legacy, 'Preferences'), 'utf8'), 'old-device');
  await writeFile(join(target, 'Preferences'), 'new-device');
  await migrateBrowserProfile(target, legacy);
  assert.equal(await readFile(join(target, 'Preferences'), 'utf8'), 'new-device');
});

test('a locked legacy profile is never copied even when the Chromium lock is a dangling symlink', async t => {
  const root = await mkdtemp(join(tmpdir(), 'profile-lock-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const legacy = join(root, 'old'); await mkdir(legacy);
  await symlink('browser-host-12345', join(legacy, 'SingletonLock'));
  await assert.rejects(migrateBrowserProfile(join(root, 'volume/new'), legacy), { message: 'browser_profile_in_use' });
});
