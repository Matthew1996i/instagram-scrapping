import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from '../server.js';
import { OnlineSim } from '../onlinesim.js';

const provider = {
  countries: async () => [{ code: 31, name: 'Netherlands' }],
  numbers: async () => [{ country: 31, localNumber: '657998141', phoneNumber: '+31657998141' }],
  messages: async () => [{ id: '1', text: 'Test message', receivedAt: '2026-10-02T15:00:00.000Z' }],
};
const server = createServer({ apiKey: 'test-secret', provider });
let baseUrl;

before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('health is public while number endpoints require API key', async () => {
  assert.equal((await fetch(`${baseUrl}/health`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/countries`)).status, 401);
});

test('allocates a public number and reads its inbox', async () => {
  const headers = { 'x-api-key': 'test-secret', 'content-type': 'application/json' };
  const allocation = await fetch(`${baseUrl}/numbers`, {
    method: 'POST', headers, body: JSON.stringify({ country: 31 }),
  });
  assert.equal(allocation.status, 200);
  assert.equal((await allocation.json()).phoneNumber, '+31657998141');
  const inbox = await fetch(`${baseUrl}/numbers/31/657998141/messages`, { headers });
  assert.equal(inbox.status, 200);
  assert.equal((await inbox.json()).messages[0].text, 'Test message');
});

test('rejects malformed country and unavailable numbers', async () => {
  const headers = { 'x-api-key': 'test-secret', 'content-type': 'application/json' };
  const invalid = await fetch(`${baseUrl}/numbers`, {
    method: 'POST', headers, body: JSON.stringify({ country: '31' }),
  });
  assert.equal(invalid.status, 400);
  const missing = await fetch(`${baseUrl}/numbers/31/999999999/messages`, { headers });
  assert.equal(missing.status, 404);
});

test('normalizes OnlineSim responses and filters messages by allocation time', async () => {
  const client = new OnlineSim(async url => {
    if (url.searchParams.has('number')) return {
      ok: true,
      json: async () => ({ response: 1, messages: { data: [
        { id: 1, text: 'old', created_at: '2026-10-01T00:00:00Z' },
        { id: 2, text: 'new', created_at: '2026-10-02T15:00:00Z' },
      ] } }),
    };
    return { ok: true, json: async () => ({ response: 1, numbers: {
      657998141: { country: 31, full_number: '31657998141', is_archive: false },
      657998142: { country: 31, full_number: '31657998142', is_archive: true },
    } }) };
  });
  assert.deepEqual(await client.numbers(31), [
    { country: 31, localNumber: '657998141', phoneNumber: '+31657998141' },
  ]);
  assert.deepEqual((await client.messages(31, '657998141', new Date('2026-10-02T00:00:00Z'))).map(x => x.text), ['new']);
});
