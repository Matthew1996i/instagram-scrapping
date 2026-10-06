import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileRegistration } from '../src/profile-registration';
import { jobParameters } from '../src/queue.service';

test('registration uses an exact canonical handle and bounded collection settings', () => {
  assert.deepEqual(profileRegistration({ source: 'instagram', username: '@Minha.Conta' }),
    { source: 'instagram', username: 'minha.conta', enabled: true });
  assert.throws(() => profileRegistration({ source: 'instagram', username: '@wrong/path' }));
  assert.throws(() => profileRegistration({ source: 'other', username: 'mine' }));
});

test('analysis jobs use profile identities, separate from collection jobs', () => {
  assert.deepEqual(jobParameters('analysis', 'Minha.Conta'),
    { kind: 'analysis', target: 'minha.conta', limit: 50, key: 'analysis:minha.conta:50' });
});
