import { savedAvatar } from './saved-avatar';
import type { Db } from 'mongodb';
import { publicConnection, type Connection, type PublicConnection } from './types';
type SavedProfile = { _id: string; fetchedAt?: string; profile?: { name?: string; profile_picture_url?: string } };
/** Selector metadata comes exclusively from saved connections and profile images. */
export async function savedConnections(database: Db, workspaceId: string, connections: Connection[], captures?: Db): Promise<PublicConnection[]> {
  const keys = connections.map(account => `${workspaceId}:${account.username}:${account.username}`);
  const saved = keys.length ? await database.collection<SavedProfile>('official_profile_cache').find({ _id: { $in: keys } },
    { projection: { fetchedAt: 1, 'profile.name': 1, 'profile.profile_picture_url': 1 } }).toArray() : [];
  const imageKeys = connections.map(account => `preview:${workspaceId}:${account.username}`);
  const images = captures && imageKeys.length ? await captures.collection<{ _id: string; body?: unknown; expiresAt?: Date }>('media_image_cache').find({ _id: { $in: imageKeys }, expiresAt: { $gt: new Date() } }, { projection: { body: 1, expiresAt: 1 } }).toArray() : [];
  const byImage = new Map(images.map(image => [image._id, image.expiresAt && new Date(image.expiresAt).getTime() > Date.now() ? savedAvatar(image.body) : null]));
  const byId = new Map(saved.map(profile => [profile._id, profile]));
  return connections.map(account => {
    const metadata = byId.get(`${workspaceId}:${account.username}:${account.username}`);
    return { ...publicConnection(account), name: metadata?.profile?.name || account.name,
      imageUrl: byImage.get(`preview:${workspaceId}:${account.username}`) || (metadata?.profile?.profile_picture_url ? `/api/assets/instagram-official/avatar?${new URLSearchParams({ connected: '1', username: account.username, version: metadata.fetchedAt || '' })}` : null) };
  });
}
