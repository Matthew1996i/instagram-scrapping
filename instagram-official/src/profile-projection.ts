import type { Db } from 'mongodb';
import type { OfficialProfile, ProfilePreview } from './profile-types';

export const preview = (profile: OfficialProfile, fetchedAt: string): ProfilePreview => ({ username: profile.username,
  name: profile.name || profile.username, biography: profile.biography || '', followers: profile.followers_count ?? null,
  posts: profile.media_count ?? null, imageUrl: profile.profile_picture_url || null, fetchedAt, provider: 'meta' });
export const projectProfile = async (database: Db, username: string, profile: OfficialProfile, capturedAt: string) => {
  const updates: Record<string, unknown> = { username, fullName: profile.name || profile.username,
    biography: profile.biography || '', fetchedAt: capturedAt, officialCapturedAt: capturedAt, officialInstagramId: profile.id };
  if (profile.profile_picture_url) updates.imageUrl = profile.profile_picture_url;
  for (const [field, value] of [['followers', profile.followers_count], ['following', profile.follows_count], ['posts', profile.media_count]] as const)
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) updates[`counts.${field}`] = value;
  await database.collection<{ _id: string }>('profiles').updateOne({ _id: username }, { $set: updates,
    $setOnInsert: { title: profile.name || profile.username } }, { upsert: true });
  if (typeof profile.followers_count === 'number' && profile.followers_count >= 0)
    await database.collection<{ _id: string }>('profile_metric_history').updateOne({ _id: `official:${username}:${capturedAt}` }, { $setOnInsert: {
      username, capturedAt, followers: profile.followers_count, following: profile.follows_count ?? null, posts: profile.media_count ?? null,
      source: 'instagram', provider: 'meta', status: 'complete',
    } }, { upsert: true });
  for (const media of profile.media?.data || []) {
    let permalink: URL;
    try { permalink = new URL(media.permalink || ''); } catch { continue; }
    if (!['www.instagram.com', 'instagram.com'].includes(permalink.hostname) || permalink.protocol !== 'https:') continue;
    const shortcode = /^\/(?:p|reel|tv)\/([A-Za-z0-9_-]{1,64})\/?$/.exec(permalink.pathname)?.[1];
    if (!shortcode) continue;
    const image = media.media_type === 'VIDEO' ? media.thumbnail_url : media.media_url;
    const assets = media.children?.data?.map((child, position) => ({ position, mediaId: child.id,
      imageUrl: child.media_type === 'VIDEO' ? child.thumbnail_url : child.media_url })).filter(asset => !!asset.imageUrl) || [];
    const existing = await database.collection<{ _id: string; media?: unknown; preview?: unknown; publishedSnapshot?: { media?: unknown } }>('posts')
      .findOne({ _id: shortcode, sourceKeys: `profile:${username}` });
    if (!existing) continue;
    const prefixes = [['media', existing.media], ['preview', existing.preview], ['publishedSnapshot.media', existing.publishedSnapshot?.media]] as const;
    const changes: Record<string, unknown> = { officialMediaId: media.id, officialCapturedAt: capturedAt };
    for (const [prefix, value] of prefixes) if (value && typeof value === 'object') {
      if (image) changes[`${prefix}.imageUrl`] = image;
      if (assets.length && prefix !== 'preview') changes[`${prefix}.assets`] = assets;
    }
    // Only update publications already associated with this profile; never mark comments or mapping complete.
    await database.collection<{ _id: string }>('posts').updateOne({ _id: shortcode, sourceKeys: `profile:${username}` }, { $set: changes });
  }
};
