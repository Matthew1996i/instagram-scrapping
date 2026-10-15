import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageUrl } from '../src/shared/image-url';
test('small avatar requests use the requested thumbnail size without changing the original URL', () => {
  const source = 'https://cdn.example.test/avatar.jpg?x=1&next=2';
  const target = new URL(imageUrl(source, 64), 'http://localhost');
  assert.equal(target.pathname, '/api/assets/images'); assert.equal(target.searchParams.get('width'), '64');
  assert.equal(target.searchParams.get('src'), source); assert.equal(target.searchParams.has('next'), false);
});
test('post images keep their larger default and missing images do not make requests', () => {
  assert.equal(new URL(imageUrl('https://cdn.example.test/post.jpg'), 'http://localhost').searchParams.get('width'), '640');
  assert.equal(imageUrl(null, 64), '');
});
