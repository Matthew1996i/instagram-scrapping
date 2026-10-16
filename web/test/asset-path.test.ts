import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isImageAssetPath } from '../src/core/api/asset-path';

test('allows official avatar and publication image proxy routes', () => {
  assert.equal(isImageAssetPath('/instagram-official/avatar'), true);
  assert.equal(isImageAssetPath('/instagram-official/media'), true);
});
test('retains registered profile and existing image routes', () => {
  assert.equal(isImageAssetPath('/profiles/_theus.pereira_/avatar'), true);
  assert.equal(isImageAssetPath('/images'), true);
});
test('does not expose OAuth, credentials, arbitrary endpoints or traversal through assets', () => {
  for (const path of ['/connections/instagram', '/instagram-official/profile', '/instagram-official/lookup',
    '/instagram-official/avatar/extra', '/profiles/../avatar', '//images', '/images/../settings', '/instagram-official/../connections']) {
    assert.equal(isImageAssetPath(path), false, path);
  }
});
