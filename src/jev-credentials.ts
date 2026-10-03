import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

function encryptionKey(): Buffer {
  const secret = process.env.JEV_KEY_ENCRYPTION_SECRET || process.env.API_KEY;
  if (!secret) throw new Error('Configure API_KEY or JEV_KEY_ENCRYPTION_SECRET');
  return createHash('sha256').update('instagram-api:jev-credentials:v1').update(secret).digest();
}

export function encryptJevKey(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { version: 1, iv: iv.toString('base64'), ciphertext: encrypted.toString('base64'),
    tag: cipher.getAuthTag().toString('base64') };
}

export function decryptJevKey(value: { version: number; iv: string; ciphertext: string; tag: string }): string {
  if (value.version !== 1) throw new Error('Unsupported JEV credential version');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(value.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(value.ciphertext, 'base64')), decipher.final()]).toString('utf8');
}
