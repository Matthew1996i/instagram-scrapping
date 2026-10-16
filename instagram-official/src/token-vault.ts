import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export class TokenVault {
  private readonly key: Buffer;
  constructor(secret: string) {
    this.key = Buffer.from(secret, 'base64');
    if (this.key.length !== 32) throw new Error('Configure a 32-byte OFFICIAL_TOKEN_ENCRYPTION_KEY');
  }
  encrypt(token: string, workspaceId: string, instagramId: string) {
    const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(Buffer.from(`${workspaceId}:${instagramId}`));
    const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return ['v1', nonce.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
  }
  decrypt(value: string, workspaceId: string, instagramId: string) {
    const [version, nonce, tag, encrypted, extra] = value.split('.');
    if (version !== 'v1' || !nonce || !tag || !encrypted || extra) throw new Error('Invalid credential envelope');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(nonce, 'base64url'));
    decipher.setAAD(Buffer.from(`${workspaceId}:${instagramId}`));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
  }
}
