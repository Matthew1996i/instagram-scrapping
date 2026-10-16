import test from 'node:test';
import assert from 'node:assert/strict';
import { Binary } from 'mongodb';
import { avatarBytes, type SavedAvatar } from '../src/profile-avatar-cache';
const body = Buffer.from('RIFF-test-avatar');
const avatar: SavedAvatar = { _id: 'profile', source: 'https://example.test/avatar', width: 96, body, cachedAt: new Date() };
test('persisted thumbnails support Mongo binary and buffers across server restarts', () => {
  assert.deepEqual(avatarBytes(avatar), body);
  assert.deepEqual(avatarBytes({ ...avatar, body: new Binary(body) }), body);
  assert.equal(avatarBytes(null), null);
  assert.equal(avatarBytes({ ...avatar, width: 640 }), null);
  assert.equal(avatarBytes({ ...avatar, body: Buffer.alloc(256 * 1024 + 1) }), null);
});
test('avatar validity is independent of a rotating CDN URL and rejects expired timestamps', async () => {
  const { avatarFresh } = await import('../src/profile-avatar-cache');
  assert.equal(avatarFresh({ ...avatar, expiresAt: new Date(1001) }, 1000), true);
  assert.equal(avatarFresh({ ...avatar, expiresAt: new Date(1000) }, 1000), false);
  assert.equal(avatarFresh({ ...avatar, expiresAt: new Date('invalid') }, 1000), false);
});
