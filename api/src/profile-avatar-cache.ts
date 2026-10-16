import { Binary } from 'mongodb';
export type SavedAvatar = { _id: string; source: string; width: number; body: Buffer | Binary; cachedAt: Date; expiresAt?: Date; expirySource?: string };
export function avatarBytes(saved?: SavedAvatar | null): Buffer | null {
  if (!saved || saved.width !== 96) return null;
  const body = Buffer.isBuffer(saved.body) ? saved.body : saved.body instanceof Binary ? Buffer.from(saved.body.buffer) : null;
  return body?.length && body.length <= 256 * 1024 ? body : null;
}

export function avatarFresh(saved?: SavedAvatar | null, now = Date.now()) {
  const expiry = saved?.expiresAt ? new Date(saved.expiresAt).getTime() : saved?.cachedAt ? new Date(saved.cachedAt).getTime() + 30 * 86400_000 : 0;
  return Number.isFinite(expiry) && expiry > now;
}
