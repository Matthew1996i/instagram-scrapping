import { createServer as createHttpServer } from 'node:http';
import { randomInt, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { OnlineSim, ProviderError } from './onlinesim.js';
import { parseTelnyxMessage, TelnyxInbox, verifyTelnyxWebhook } from './telnyx.js';

const MAX_BODY_BYTES = 4096;
const MAX_WEBHOOK_BYTES = 65536;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function authorized(header, apiKey) {
  if (typeof header !== 'string') return false;
  const supplied = Buffer.from(header);
  const expected = Buffer.from(apiKey);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function json(response, status, payload) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new HttpError(415, 'Content-Type must be application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new HttpError(400, 'Invalid JSON object');
  }
}

function countryCode(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 999) {
    throw new HttpError(400, 'country must be a numeric calling code');
  }
  return value;
}

export function createServer({
  apiKey, provider = new OnlineSim(), telnyxPublicKey,
  telnyxWebhookToken, telnyxPhoneNumber, telnyxInbox = new TelnyxInbox(),
}) {
  if (!apiKey) throw new Error('API_KEY must be configured');

  return createHttpServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/health') {
        return json(response, 200, { status: 'ok' });
      }
      if (request.method === 'POST' &&
          (url.pathname === '/webhooks/telnyx' || url.pathname.startsWith('/webhooks/telnyx/'))) {
        if (telnyxPublicKey) {
          if (url.pathname !== '/webhooks/telnyx') throw new HttpError(404, 'Route not found');
        } else if (telnyxWebhookToken) {
          const supplied = url.pathname.slice('/webhooks/telnyx/'.length);
          if (url.pathname === '/webhooks/telnyx' || !authorized(supplied, telnyxWebhookToken)) {
            throw new HttpError(401, 'Invalid Telnyx webhook token');
          }
        } else {
          throw new HttpError(503, 'Telnyx webhook is not configured');
        }
        if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
          throw new HttpError(415, 'Content-Type must be application/json');
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > MAX_WEBHOOK_BYTES) throw new HttpError(413, 'Request body too large');
          chunks.push(chunk);
        }
        const raw = Buffer.concat(chunks);
        if (telnyxPublicKey && !verifyTelnyxWebhook(raw, request.headers, telnyxPublicKey)) {
          throw new HttpError(401, 'Invalid Telnyx signature');
        }
        let event;
        try {
          event = JSON.parse(raw.toString('utf8'));
        } catch {
          throw new HttpError(400, 'Invalid JSON object');
        }
        let message;
        try {
          message = parseTelnyxMessage(event);
        } catch {
          throw new HttpError(400, 'Invalid Telnyx message event');
        }
        if (message && (!telnyxPhoneNumber || message.to === telnyxPhoneNumber)) {
          await telnyxInbox.add(message);
        }
        return json(response, 200, { received: true });
      }
      if (!authorized(request.headers['x-api-key'], apiKey)) {
        throw new HttpError(401, 'Invalid API key');
      }
      if (request.method === 'GET' && url.pathname === '/telnyx/messages') {
        const sinceInput = url.searchParams.get('since');
        const since = sinceInput ? new Date(sinceInput) : undefined;
        if (since && Number.isNaN(since.getTime())) throw new HttpError(400, 'Invalid since timestamp');
        const to = url.searchParams.get('to') || telnyxPhoneNumber || undefined;
        if (to && !/^\+[1-9]\d{6,14}$/.test(to)) throw new HttpError(400, 'Invalid to number');
        return json(response, 200, { messages: await telnyxInbox.list({ to, since }) });
      }
      if (request.method === 'GET' && url.pathname === '/countries') {
        return json(response, 200, { countries: await provider.countries() });
      }
      if (request.method === 'POST' && url.pathname === '/numbers') {
        const body = await readJson(request);
        const country = countryCode(body.country ?? 31);
        const numbers = await provider.numbers(country);
        if (!numbers.length) throw new HttpError(503, 'No free public numbers available for this country');
        return json(response, 200, {
          ...numbers[randomInt(numbers.length)],
          shared: true,
          notice: 'Public shared inbox; the number is not reserved and messages are visible to others.',
        });
      }
      const match = /^\/numbers\/(\d{1,3})\/(\d{5,15})\/messages$/.exec(url.pathname);
      if (request.method === 'GET' && match) {
        const country = countryCode(Number(match[1]));
        const localNumber = match[2];
        const sinceInput = url.searchParams.get('since');
        const since = sinceInput ? new Date(sinceInput) : undefined;
        if (since && Number.isNaN(since.getTime())) throw new HttpError(400, 'Invalid since timestamp');
        const known = await provider.numbers(country);
        if (!known.some(item => item.localNumber === localNumber)) {
          throw new HttpError(404, 'Public number not available');
        }
        const messages = await provider.messages(country, localNumber, since);
        return json(response, 200, { country, localNumber, shared: true, messages });
      }
      throw new HttpError(404, 'Route not found');
    } catch (error) {
      const status = error instanceof HttpError ? error.status : error instanceof ProviderError ? 502 : 500;
      json(response, status, { error: status === 500 ? 'Internal server error' : error.message });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3003);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  createServer({
    apiKey: process.env.API_KEY,
    telnyxPublicKey: process.env.TELNYX_PUBLIC_KEY,
    telnyxWebhookToken: process.env.TELNYX_WEBHOOK_TOKEN,
    telnyxPhoneNumber: process.env.TELNYX_PHONE_NUMBER,
    telnyxInbox: new TelnyxInbox(process.env.TELNYX_INBOX_FILE),
  }).listen(port, '0.0.0.0');
}
