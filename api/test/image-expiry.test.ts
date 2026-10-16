import test from 'node:test';
import assert from 'node:assert/strict';
import { imageExpiry } from '../src/image-expiry';
test('honors upstream freshness and records when the expiry is local', () => {
  assert.equal(imageExpiry(new Headers({ 'cache-control': 'public, max-age=3600', age: '600' }), 1000).expiresAt.getTime(), 3001000);
  assert.equal(imageExpiry(new Headers({ expires: 'Thu, 15 Oct 2026 12:00:00 GMT' }), Date.parse('2026-10-15T11:00:00Z')).expirySource, 'upstream');
  assert.equal(imageExpiry(new Headers({ 'cache-control': 'no-store' }), 1000).expiresAt.getTime(), 1000);
  assert.equal(imageExpiry(new Headers({ expires: 'invalid' }), 1000).expirySource, 'local');
  assert.equal(imageExpiry(new Headers(), 1000).expiresAt.getTime(), 1000 + 30 * 86400_000);
});
