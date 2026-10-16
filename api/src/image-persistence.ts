import { Binary } from 'mongodb';
export type CachedImage = { _id: string; source: string; body: Buffer | Binary; cachedAt: Date; expiresAt: Date };
export const cachedImageBytes = (saved: CachedImage | null | undefined) => {
  const body = saved?.body;
  const bytes = Buffer.isBuffer(body) ? body : body instanceof Binary ? Buffer.from(body.buffer) : null;
  return bytes?.length && bytes.length <= 1024 * 1024 ? bytes : null;
};
