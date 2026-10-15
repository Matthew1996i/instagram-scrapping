import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountProfileChanged, accountProfileSchema, initialAccountProfile } from '../src/services/auth/account-profile.validation';
const user = { id: 'test', name: 'Ana Silva', email: 'ana@example.test' };
test('selecting an avatar marks the account dirty and validates the curated catalog', () => {
  const baseline = initialAccountProfile(user), values = { ...baseline, avatarUrl: '/avatars/owl.webp' };
  assert.equal(accountProfileChanged(values, baseline), true);
  assert.equal(accountProfileSchema.parse(values).avatarUrl, '/avatars/owl.webp');
  assert.equal(accountProfileSchema.safeParse({ ...values, avatarUrl: 'https://example.test/avatar.webp' }).success, false);
});
test('legacy account names populate separate fields, phone is optional and unchanged data hides save', () => {
  const baseline = initialAccountProfile(user);
  assert.equal(baseline.firstName, 'Ana'); assert.equal(baseline.lastName, 'Silva'); assert.equal(baseline.phone, '');
  assert.equal(accountProfileChanged({ ...baseline }, baseline), false);
  assert.equal(accountProfileChanged({ ...baseline, firstName: 'Ana ' }, baseline), false);
  assert.equal(accountProfileChanged({ ...baseline, lastName: 'Souza' }, baseline), true);
  assert.equal(accountProfileChanged({ ...baseline, phone: '+55 (11) 99999-9999' }, baseline), true);
  const parsed = accountProfileSchema.parse(baseline); assert.equal('password' in parsed, false); assert.equal('email' in parsed, false);
});
test('a password edit shows save, accepts simple passwords and requires current password and matching confirmation', () => {
  const baseline = initialAccountProfile(user), update = { ...baseline, currentPassword: 'old', password: 'a', confirmPassword: 'a' };
  assert.equal(accountProfileChanged(update, baseline), true); assert.equal(accountProfileSchema.safeParse(update).success, true);
  assert.equal(accountProfileSchema.safeParse({ ...update, currentPassword: '' }).success, false);
  assert.equal(accountProfileSchema.safeParse({ ...update, confirmPassword: 'different' }).success, false);
  assert.equal(accountProfileSchema.safeParse({ ...baseline, currentPassword: 'old' }).success, false);
});
