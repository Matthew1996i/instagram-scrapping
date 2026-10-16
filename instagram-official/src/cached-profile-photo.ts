import type { Db } from 'mongodb';
import { savedAvatar } from './saved-avatar';
/** Expired entries may remain until MongoDB's TTL sweep; always check expiry on read. */
export async function cachedProfilePhoto(database: Db, workspaceId: string, username: string, now = Date.now()) {
  const image = await database.collection<{ _id: string; body?: unknown; expiresAt?: Date }>('media_image_cache').findOne({
    _id: `preview:${workspaceId}:${username}`, expiresAt: { $gt: new Date(now) },
  }, { projection: { body: 1, expiresAt: 1 } });
  if (!image?.expiresAt || !(new Date(image.expiresAt).getTime() > now)) return null;
  return savedAvatar(image.body);
}
