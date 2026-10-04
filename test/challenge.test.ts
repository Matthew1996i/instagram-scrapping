import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectChallenge } from '../src/challenge';

test('detects visible CAPTCHA and verification pages', () => {
  assert.equal(detectChallenge('https://www.instagram.com/p/ABC/', '', true), 'captcha');
  assert.equal(detectChallenge('https://www.instagram.com/auth_platform/recaptcha/', '', false), 'captcha');
  assert.equal(detectChallenge('https://www.instagram.com/challenge/123/', '', false), 'verification');
  assert.equal(detectChallenge('https://www.instagram.com/', 'Confirm it is you', false), 'verification');
  assert.equal(detectChallenge('https://www.instagram.com/p/ABC/', 'A normal post', false), null);
  assert.equal(detectChallenge('https://www.instagram.com/p/ABC/', 'My post explains what a captcha is', false), null);
  assert.equal(detectChallenge('https://www.instagram.com/accounts/login/', 'Check your other device', false), 'verification');
  assert.equal(detectChallenge('https://www.instagram.com/accounts/login/', 'Digite o código de confirmação', false), 'verification');
  assert.equal(detectChallenge('https://www.instagram.com/p/ABC/', 'Check your other device', false), null);
});
