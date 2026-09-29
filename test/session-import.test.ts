import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInstagramDevtoolsCookies } from '../src/session-import';

test('imports only Instagram rows from a DevTools cookie table', () => {
  const table = [
    'sessionid\tsecret-value\t.instagram.com\t/\t2027-03-19T14:23:21.120Z\t87',
    'csrftoken\ttoken-value\t.instagram.com\t/\tSession\t41',
    'xs\tfacebook-secret\t.facebook.com\t/\tSession\t88',
  ].join('\n');
  const cookies = parseInstagramDevtoolsCookies(table);
  assert.deepEqual(cookies.map((cookie) => cookie.name), ['sessionid', 'csrftoken']);
  assert.equal(cookies[0].expires, Math.floor(Date.parse('2027-03-19T14:23:21.120Z') / 1000));
});

test('rejects a table without an Instagram session cookie', () => {
  assert.throws(() => parseInstagramDevtoolsCookies('xs\tsecret\t.facebook.com\t/\tSession'));
});
