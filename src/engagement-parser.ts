import type { Account, Comment, Location, Media, MediaAsset, Metrics } from './instagram.types';
import { locateCountry } from './geography';

type ObjectValue = Record<string, any>;
export const object = (value: unknown): ObjectValue => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const text = (value: unknown): string | null => typeof value === 'string' ? value : null;
const bool = (value: unknown): boolean | null => typeof value === 'boolean' ? value : null;
const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
export const count = (...values: unknown[]): number | null => values.map(number).find(v => v !== null && Number.isSafeInteger(v)) ?? null;
export const identifier = (value: unknown): string | null => typeof value === 'string' && value ? value :
  typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : null;
const url = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  try { const parsed = new URL(value); return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? value : null; } catch { return null; }
};
const date = (value: unknown): string | null => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const d = new Date(value * 1000); return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

export function parseAccount(raw: unknown): Account | null {
  const u = object(raw);
  if (typeof u.username !== 'string' || !/^[A-Za-z0-9._]{1,30}$/.test(u.username)) return null;
  return { instagramId: identifier(u.pk ?? u.id), username: u.username.toLowerCase(), fullName: text(u.full_name),
    url: `https://www.instagram.com/${u.username.toLowerCase()}/`,
    profilePictureUrl: url(u.profile_pic_url ?? u.profile_pic_url_hd), isVerified: bool(u.is_verified), isPrivate: bool(u.is_private) };
}

export function parseComment(raw: unknown, parentId: string | null = null, shortcode?: string): Comment | null {
  const c = object(raw); const id = identifier(c.pk ?? c.id);
  if (!id || typeof c.text !== 'string') return null;
  const author = parseAccount(c.user ?? c.owner);
  const parent = identifier(c.parent_comment_id) ?? parentId;
  const postUrl = shortcode && /^[A-Za-z0-9_-]{1,64}$/.test(shortcode) ? `https://www.instagram.com/p/${shortcode}/` : null;
  const permalink = postUrl && /^[A-Za-z0-9_-]+$/.test(id) && (!parent || /^[A-Za-z0-9_-]+$/.test(parent))
    ? `${postUrl}c/${parent || id}/${parent ? `r/${id}/` : ''}` : null;
  return { id, username: author?.username || '', author, text: c.text, createdAt: date(c.created_at ?? c.created_at_utc),
    url: permalink, postUrl, profileUrl: author?.url ?? null,
    likeCount: count(c.comment_like_count, object(c.edge_liked_by).count),
    parentId: parent,
    replyCount: count(c.child_comment_count, object(c.edge_threaded_comments).count) };
}

export function parseComments(raw: unknown, shortcode?: string): Comment[] {
  const result: Comment[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const comment = parseComment(item, null, shortcode); if (!comment) continue;
    result.push(comment);
    const replies = object(item).preview_child_comments ?? object(object(item).edge_threaded_comments).edges?.map((e: unknown) => object(e).node) ?? [];
    for (const reply of Array.isArray(replies) ? replies : []) {
      const parsed = parseComment(reply, comment.id, shortcode); if (parsed) result.push(parsed);
    }
  }
  const unique = new Map<string, Comment>();
  for (const comment of result) {
    const previous = unique.get(comment.id);
    unique.set(comment.id, previous ? { ...comment,
      author: comment.author ?? previous.author,
      username: comment.username || previous.username,
      url: comment.parentId ? comment.url : previous.parentId ? previous.url : comment.url,
      profileUrl: comment.profileUrl ?? previous.profileUrl,
      likeCount: comment.likeCount ?? previous.likeCount,
      replyCount: comment.replyCount ?? previous.replyCount,
      parentId: comment.parentId ?? previous.parentId,
      createdAt: comment.createdAt ?? previous.createdAt,
    } : comment);
  }
  return [...unique.values()];
}

function asset(raw: unknown, position: number): MediaAsset {
  const m = object(raw); const image = object(object(m.image_versions2).candidates?.[0]);
  const video = object(m.video_versions?.[0] ?? m.video_resources?.[0]);
  return { position, mediaId: identifier(m.pk ?? m.id), type: m.media_type === 2 || m.is_video === true ? 'video' : 'image',
    imageUrl: url(image.url ?? m.display_url ?? m.thumbnail_src), videoUrl: url(video.url ?? video.src ?? m.video_url),
    width: number(m.original_width ?? object(m.dimensions).width ?? image.width),
    height: number(m.original_height ?? object(m.dimensions).height ?? image.height),
    duration: number(m.video_duration), accessibilityCaption: text(m.accessibility_caption) };
}

export function parseMedia(raw: unknown, fetchedAt = new Date().toISOString()): Media | null {
  const m = object(raw); const shortcode = text(m.code ?? m.shortcode);
  if (!shortcode || !/^[A-Za-z0-9_-]{1,64}$/.test(shortcode)) return null;
  const type = m.product_type === 'clips' || (typeof m.link === 'string' && m.link.includes('/reel/')) ? 'reel' : 'post';
  const caption = text(object(m.caption).text ?? m.caption ?? object(m.edge_media_to_caption).edges?.[0]?.node?.text);
  const children = m.carousel_media ?? object(m.edge_sidecar_to_children).edges?.map((e: unknown) => object(e).node);
  const assets = (Array.isArray(children) && children.length ? children : [m]).map(asset);
  const metrics: Metrics = {
    likeCount: count(m.like_count, object(m.edge_media_preview_like).count, object(m.edge_liked_by).count),
    commentCount: count(m.comment_count, object(m.edge_media_to_parent_comment).count, object(m.edge_media_to_comment).count),
    shareCount: count(m.share_count), repostCount: count(m.media_repost_count, m.repost_count, m.reshare_count),
    viewCount: count(m.view_count, m.video_view_count),
    playCount: count(m.play_count, m.ig_play_count, m.video_play_count), saveCount: count(m.save_count),
  };
  const locationData = object(m.location); const locationId = identifier(locationData.pk ?? locationData.id);
  let address:Record<string,any>={};
  try { address=object(typeof locationData.address_json==='string'?JSON.parse(locationData.address_json):locationData.address_json); } catch {}
  const location: Location | null = locationId ? { id: locationId, url:`https://www.instagram.com/explore/locations/${encodeURIComponent(locationId)}/`,name: text(locationData.name),
    ...locateCountry(locationData.lat,locationData.lng,locationData.country_code??address.country_code),
    latitude: typeof locationData.lat === 'number' ? locationData.lat : null,
    longitude: typeof locationData.lng === 'number' ? locationData.lng : null } : null;
  return { shortcode, type, url: `https://www.instagram.com/${type === 'reel' ? 'reel' : 'p'}/${shortcode}/`,
    mediaId: identifier(m.pk ?? m.id), title: null, description: caption, caption,
    owner: parseAccount(m.user ?? m.owner), imageUrl: assets[0]?.imageUrl ?? null, videoUrl: assets[0]?.videoUrl ?? null,
    publishedAt: date(m.taken_at ?? m.taken_at_timestamp), fetchedAt, metrics, assets, location,
    hashtags: [...new Set(Array.from((caption || '').matchAll(/#([\p{L}\p{N}_]+)/gu), match => match[1].toLowerCase()))],
    mentions: [...new Set(Array.from((caption || '').matchAll(/@([A-Za-z0-9._]{1,30})/g), match => match[1].toLowerCase()))],
    accessibilityCaption: text(m.accessibility_caption), commentsDisabled: bool(m.comments_disabled),
    likeCountHidden: bool(m.like_and_view_counts_disabled), isPaidPartnership: bool(m.is_paid_partnership), detailsAvailable: true };
}

// Traverse only content objects, retaining a field allowlist rather than raw session responses.
export function extractMedia(payload: unknown, shortcode?: string): Media[] {
  const found = new Map<string, Media>(); const pending: unknown[] = [payload];
  let visited = 0;
  while (pending.length && visited++ < 30_000) {
    const raw = pending.pop(); if (!raw || typeof raw !== 'object') continue;
    if (Array.isArray(raw)) { pending.push(...raw); continue; }
    const node = object(raw);
    // API errors also have a "code". Require content fields before interpreting it as a post.
    const contentShape = [1, 2, 8].includes(node.media_type) || typeof node.is_video === 'boolean' ||
      node.image_versions2 || node.display_url || node.carousel_media || node.edge_sidecar_to_children ||
      node.edge_media_to_caption || node.caption || node.taken_at || node.taken_at_timestamp;
    if ((node.code || node.shortcode) && contentShape) {
      const media = parseMedia(node);
      if (media && (!shortcode || media.shortcode === shortcode)) {
        const previous = found.get(media.shortcode);
        if (!previous || (media.owner && !previous.owner) || media.metrics?.likeCount !== null) found.set(media.shortcode, media);
      }
    }
    pending.push(...Object.values(node));
  }
  return [...found.values()];
}
