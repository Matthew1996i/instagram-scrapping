import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptJevKey, decryptJevKey } from '../src/jev-credentials';

test('JEV credentials are encrypted with integrity protection', () => {
  const before = process.env.JEV_KEY_ENCRYPTION_SECRET;
  process.env.JEV_KEY_ENCRYPTION_SECRET = 'test-only-encryption-secret';
  try {
    const stored = encryptJevKey('example-secret-key');
    assert.equal(decryptJevKey(stored), 'example-secret-key');
    assert.ok(!JSON.stringify(stored).includes('example-secret-key'));
    assert.throws(() => decryptJevKey({ ...stored, ciphertext: Buffer.from('tampered').toString('base64') }));
  } finally {
    if (before === undefined) delete process.env.JEV_KEY_ENCRYPTION_SECRET;
    else process.env.JEV_KEY_ENCRYPTION_SECRET = before;
  }
});
