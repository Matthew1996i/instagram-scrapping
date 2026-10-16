import type { Db } from 'mongodb';
import { avatarBytes, avatarFresh, type SavedAvatar } from './profile-avatar-cache';
export async function monitoringAvatars(database: Db | undefined, usernames: string[]) {
  const images = database && usernames.length ? await database.collection<SavedAvatar>('profile_avatar_cache')
    .find({ _id: { $in: usernames } }).toArray() : [];
  return new Map(images.map(image => {
    const bytes = avatarFresh(image) ? avatarBytes(image) : null;
    const safe = bytes && bytes.length <= 16 * 1024 && bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
    return [image._id, safe ? `data:image/webp;base64,${bytes.toString('base64')}` : null];
  }));
}
