import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMonitoringProfileUpdate } from '../src/shared/monitoring-profile-update';
import type { Registration } from '../src/services/profiles/profiles.types';
test('live metric updates preserve the saved avatar and do not turn unknown counts into zeros', () => {
  const rows = [{ username: 'mine', snapshot: { imageUrl: 'data:image/webp;base64,photo', counts: { followers: 10, posts: 5 } } }, { username: 'other' }] as Registration[];
  const result = applyMonitoringProfileUpdate(rows, { username: 'mine', name: 'New name', followers: 11, posts: null, fetchedAt: 'now' })!;
  assert.equal(result[0].snapshot?.imageUrl, rows[0].snapshot?.imageUrl);
  assert.equal(result[0].snapshot?.counts?.followers, 11); assert.equal(result[0].snapshot?.counts?.posts, 5);
  assert.equal(result[1], rows[1]);
});
