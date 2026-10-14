import { Binary } from 'mongodb';
export type SavedAvatar = { _id: string; source: string; width: number; body: Buffer | Binary; cachedAt: Date };
export function avatarBytes(saved?: SavedAvatar | null): Buffer | null {
  if (!saved || saved.width !== 96) return null;
  const body = Buffer.isBuffer(saved.body) ? saved.body : saved.body instanceof Binary ? Buffer.from(saved.body.buffer) : null;
  return body?.length && body.length <= 256 * 1024 ? body : null;
}
