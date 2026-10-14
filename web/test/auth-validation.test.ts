import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAuth, passwordRules } from '../src/services/auth/auth.validation';
const input = { name: ' Teste ', email: ' USER@EXAMPLE.TEST ', password: 'Senha-segura123!', confirmPassword: 'Senha-segura123!' };
test('signup normalizes email and validates every visible password requirement', () => {
  const result = validateAuth('register', input); assert.ok(result.data); assert.equal((result.data as { email: string }).email, 'user@example.test');
  for (const password of ['abc', 'somente-minusculas123!', 'SOMENTE-MAIUSCULAS123!', 'SemNumerosSeguros!', 'SemSimbolos12345']) {
    assert.ok(validateAuth('register', { ...input, password, confirmPassword: password }).fieldErrors.password);
    assert.ok(passwordRules.some(rule => !rule.test(password)));
  }
  assert.ok(validateAuth('register', { ...input, confirmPassword: 'outra' }).fieldErrors.confirmPassword);
});
test('recovery and login reject invalid input without forcing legacy password composition', () => {
  assert.ok(validateAuth('forgot-password', { email: 'invalid' }).fieldErrors.email);
  assert.ok(validateAuth('reset-password', { ...input, token: 'invalid' }).fieldErrors.token);
  assert.ok(validateAuth('login', { email: 'user@example.test', password: 'legacy-password' }).data);
  assert.equal(validateAuth('register', null).data, undefined);
});
