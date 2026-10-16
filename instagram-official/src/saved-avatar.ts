import { Binary } from 'mongodb';
export const savedAvatar = (body: unknown): string | null => {
  const bytes = Buffer.isBuffer(body) ? body : body instanceof Binary ? Buffer.from(body.buffer) : null;
  if (!bytes || bytes.length > 16_384 || bytes.subarray(0, 4).toString() !== 'RIFF' || bytes.subarray(8, 12).toString() !== 'WEBP') return null;
  return `data:image/webp;base64,${bytes.toString('base64')}`;
};
