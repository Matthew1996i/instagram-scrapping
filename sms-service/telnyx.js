import { createPublicKey, verify } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const MAX_WEBHOOK_AGE_SECONDS = 300;

export function verifyTelnyxWebhook(body, headers, publicKey, now = Date.now()) {
  const timestamp = headers['telnyx-timestamp'];
  const signature = headers['telnyx-signature-ed25519'];
  if (typeof timestamp !== 'string' || !/^\d{10}$/.test(timestamp)) return false;
  if (Math.abs(Math.floor(now / 1000) - Number(timestamp)) > MAX_WEBHOOK_AGE_SECONDS) return false;
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return false;

  try {
    const keyBytes = Buffer.from(publicKey, 'base64');
    if (keyBytes.length !== 32 || Buffer.from(keyBytes.toString('base64'), 'base64').length !== 32) return false;
    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, keyBytes]), format: 'der', type: 'spki',
    });
    const signed = Buffer.concat([Buffer.from(`${timestamp}|`), body]);
    return verify(null, signed, key, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

export function parseTelnyxMessage(event) {
  const data = event?.data;
  if (data?.event_type !== 'message.received') return null;
  const payload = data.payload;
  const to = Array.isArray(payload?.to) ? payload.to[0]?.phone_number : payload?.to?.phone_number;
  const from = payload?.from?.phone_number;
  const receivedAt = new Date(data.occurred_at);
  if (typeof data.id !== 'string' || !data.id || typeof payload?.text !== 'string' ||
      typeof from !== 'string' || typeof to !== 'string' ||
      Number.isNaN(receivedAt.getTime())) {
    throw new Error('Invalid Telnyx message event');
  }
  return {
    eventId: data.id,
    id: String(payload.id ?? data.id),
    from,
    to,
    text: payload.text,
    receivedAt: receivedAt.toISOString(),
  };
}

export class TelnyxInbox {
  constructor(filePath) {
    this.filePath = filePath;
    this.messages = new Map();
    this.pending = Promise.resolve();
    this.ready = this.load();
  }

  async load() {
    if (!this.filePath) return;
    let contents;
    try {
      contents = await readFile(this.filePath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    for (const line of contents.split('\n')) {
      if (!line) continue;
      const item = JSON.parse(line);
      if (typeof item.eventId === 'string') this.messages.set(item.eventId, item);
    }
  }

  async add(message) {
    const operation = this.pending.then(async () => {
      await this.ready;
      if (this.messages.has(message.eventId)) return false;
      if (this.filePath) {
        await mkdir(dirname(this.filePath), { recursive: true });
        await appendFile(this.filePath, `${JSON.stringify(message)}\n`, { mode: 0o600 });
      }
      this.messages.set(message.eventId, message);
      return true;
    });
    this.pending = operation.catch(() => {});
    return operation;
  }

  async list({ to, since, limit = 100 } = {}) {
    await this.ready;
    return [...this.messages.values()]
      .filter(item => (!to || item.to === to) && (!since || new Date(item.receivedAt) >= since))
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      .slice(0, limit);
  }
}
