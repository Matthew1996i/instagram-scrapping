import test from 'node:test';
import assert from 'node:assert/strict';
import { Binary } from 'mongodb';
import { savedAvatar } from '../src/saved-avatar';
test('saved small WebP thumbnails can render without another image request', () => {
  const bytes = Buffer.from('RIFF0000WEBPthumbnail');
  assert.equal(savedAvatar(bytes), `data:image/webp;base64,${bytes.toString('base64')}`);
  assert.equal(savedAvatar(new Binary(bytes)), savedAvatar(bytes));
});
test('invalid, oversized or executable image formats are never inlined', () => {
  assert.equal(savedAvatar(Buffer.from('<svg onload="alert(1)">')), null);
  assert.equal(savedAvatar(Buffer.concat([Buffer.from('RIFF0000WEBP'), Buffer.alloc(20_000)])), null);
  assert.equal(savedAvatar(undefined), null);
});
