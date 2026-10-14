import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserProfileUser } from '../src/browser-profile';

test('renamed profiles are accepted only with the confirmed Instagram ID', () => {
  const payload = { data: { user: { pk: '52034095422', username: 'iprblefaroplastia', follower_count: 335800, following_count: 500 } } };
  assert.equal(browserProfileUser(payload, 'ipr.blefaroplastia'), null);
  assert.equal(browserProfileUser(payload, 'ipr.blefaroplastia', '999'), null);
  const matched = browserProfileUser(payload, 'ipr.blefaroplastia', '52034095422');
  assert.equal(matched?.username, 'iprblefaroplastia');
  assert.equal(matched?.follower_count, 335800);
});
