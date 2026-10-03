import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createServer } from '../server.js';
import { TelnyxInbox } from '../telnyx.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const publicKeyBase64 = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const directory = await mkdtemp(join(tmpdir(), 'sms-telnyx-'));
const filePath = join(directory, 'messages.jsonl');
const server = createServer({
  apiKey: 'test-secret',
  telnyxPublicKey: publicKeyBase64,
  telnyxPhoneNumber: '+12025550123',
  telnyxInbox: new TelnyxInbox(filePath),
});
let baseUrl;

before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function signedRequest(event, timestamp = String(Math.floor(Date.now() / 1000))) {
  const body = JSON.stringify(event);
  const signature = sign(null, Buffer.from(`${timestamp}|${body}`), privateKey).toString('base64');
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'telnyx-timestamp': timestamp,
      'telnyx-signature-ed25519': signature,
    },
    body,
  };
}

const event = {
  data: {
    id: 'event-1', event_type: 'message.received',
    occurred_at: '2026-10-02T15:00:00Z',
    payload: {
      id: 'message-1', from: { phone_number: '+15551234567' },
      to: [{ phone_number: '+12025550123' }], text: 'Teste Telnyx',
    },
  },
};

test('accepts signed inbound SMS, deduplicates retries, and persists the inbox', async () => {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(`${baseUrl}/webhooks/telnyx`, signedRequest(event));
    assert.equal(response.status, 200);
  }
  const inbox = await fetch(`${baseUrl}/telnyx/messages`, { headers: { 'x-api-key': 'test-secret' } });
  assert.equal(inbox.status, 200);
  const messages = (await inbox.json()).messages;
  assert.equal(messages.length, 1);
  assert.equal(messages[0].text, 'Teste Telnyx');
  assert.equal((await readFile(filePath, 'utf8')).trim().split('\n').length, 1);
  const restored = new TelnyxInbox(filePath);
  assert.equal((await restored.list()).length, 1);
});

test('rejects invalid signatures and expired webhooks', async () => {
  const unsigned = await fetch(`${baseUrl}/webhooks/telnyx`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event),
  });
  assert.equal(unsigned.status, 401);
  const expired = await fetch(`${baseUrl}/webhooks/telnyx`, signedRequest(event, '1760000000'));
  assert.equal(expired.status, 401);
  const inbox = await fetch(`${baseUrl}/telnyx/messages`);
  assert.equal(inbox.status, 401);
});

test('ignores other event types and messages for a different number', async () => {
  const otherNumber = structuredClone(event);
  otherNumber.data.id = 'event-2';
  otherNumber.data.payload.to[0].phone_number = '+12025559999';
  assert.equal((await fetch(`${baseUrl}/webhooks/telnyx`, signedRequest(otherNumber))).status, 200);
  const otherType = structuredClone(event);
  otherType.data.event_type = 'message.sent';
  assert.equal((await fetch(`${baseUrl}/webhooks/telnyx`, signedRequest(otherType))).status, 200);
  const restored = new TelnyxInbox(filePath);
  assert.equal((await restored.list()).length, 1);
});

test('accepts a private webhook token when the account has no signing public key', async () => {
  const tokenServer = createServer({
    apiKey: 'test-secret', telnyxWebhookToken: 'test-webhook-token',
    telnyxPhoneNumber: '+12025550123',
  });
  await new Promise(resolve => tokenServer.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${tokenServer.address().port}`;
    const invalid = await fetch(`${url}/webhooks/telnyx/wrong`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event),
    });
    assert.equal(invalid.status, 401);
    const valid = await fetch(`${url}/webhooks/telnyx/test-webhook-token`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event),
    });
    assert.equal(valid.status, 200);
    const inbox = await fetch(`${url}/telnyx/messages`, { headers: { 'x-api-key': 'test-secret' } });
    assert.equal((await inbox.json()).messages.length, 1);
  } finally {
    tokenServer.close();
  }
});
