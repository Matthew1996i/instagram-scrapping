import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validAudioUrl, transcribeAudio } from '../src/local-captcha';

test('audio downloads are restricted to actual recaptcha payload hosts and paths', () => {
  assert.equal(validAudioUrl('https://www.google.com/recaptcha/api2/payload?p=test'), true);
  assert.equal(validAudioUrl('https://www.recaptcha.net/recaptcha/enterprise/payload?p=test'), true);
  for (const value of ['http://www.google.com/recaptcha/api2/payload', 'https://evil.com/recaptcha/api2/payload', 'https://www.google.com.evil.com/recaptcha/api2/payload', 'http://169.254.169.254/', 'file:///etc/passwd', 'https://www.google.com/search', 'https://user:pass@www.google.com/recaptcha/api2/payload']) {
    assert.equal(validAudioUrl(value), false);
  }
});

test('sends only audio bytes to the local transcriber; rejects errors without leaking server response', async (t) => {
  let payload: RequestInit | undefined;
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    payload = init;
    return new Response(JSON.stringify({ text: 'hello world' }), { status: 200 });
  });
  assert.equal(await transcribeAudio('http://captcha-audio:8080', Buffer.from('audio')), 'hello world');
  assert.deepEqual(payload?.body, Buffer.from('audio'));
  assert.equal(payload?.redirect, 'error');
  t.mock.method(globalThis, 'fetch', async () => new Response('private upstream details', { status: 500 }));
  await assert.rejects(transcribeAudio('http://captcha-audio:8080', Buffer.from('audio')), { message: 'local_audio_unavailable' });
});
