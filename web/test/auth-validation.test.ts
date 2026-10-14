import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAuth } from '../src/services/auth/auth.validation';
const input = { name: ' Teste ', email: ' USER@EXAMPLE.TEST ', password: 'a', confirmPassword: 'a' };
test('signup normalizes email and accepts passwords without strength requirements', () => {
  const result = validateAuth('register', input); assert.ok(result.data); assert.equal((result.data as { email: string }).email, 'user@example.test');
  for (const password of ['a', '123', 'senha', 'MAIUSCULAS', 'a'.repeat(256)]) {
    assert.ok(validateAuth('register', { ...input, password, confirmPassword: password }).data);
    assert.ok(validateAuth('reset-password', { ...input, password, confirmPassword: password, token: 'a'.repeat(43) }).data);
    assert.ok(validateAuth('login', { email: input.email, password }).data);
  }
  assert.ok(validateAuth('register', { ...input, confirmPassword: 'outra' }).fieldErrors.confirmPassword);
  assert.ok(validateAuth('register', { ...input, password: '', confirmPassword: '' }).fieldErrors.password);
});
test('recovery still requires a valid address and reset link', () => {
  assert.ok(validateAuth('forgot-password', { email: 'invalid' }).fieldErrors.email);
  assert.ok(validateAuth('reset-password', { ...input, token: 'invalid' }).fieldErrors.token);
  assert.equal(validateAuth('register', null).data, undefined);
});
