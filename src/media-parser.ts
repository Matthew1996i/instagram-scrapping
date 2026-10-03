import type { Profile } from './instagram.types';
import { parseMedia } from './engagement-parser';

type Link = Profile['links'][number];

export function shortcodeToMediaId(shortcode: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(shortcode)) throw new Error('Invalid Instagram shortcode');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let id = 0n;
  for (const character of shortcode) id = id * 64n + BigInt(alphabet.indexOf(character));
  return id.toString();
}

export function extractTimelineLinks(payload: unknown): Link[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as { data?: Record<string, unknown> }).data;
  const feed = data?.xdt_api__v1__feed__user_timeline_graphql_connection as
    | { edges?: Array<{ node?: { code?: unknown; product_type?: unknown; link?: unknown } }> }
    | undefined;
  if (!Array.isArray(feed?.edges)) return [];
  return feed.edges.flatMap(({ node }) => {
    if (typeof node?.code !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(node.code)) return [];
    const type: Link['type'] = node.product_type === 'clips' ||
      (typeof node.link === 'string' && /\/reel\//.test(node.link)) ? 'reel' : 'post';
    const media = parseMedia(node);
    const preview = media && (media.imageUrl || media.caption || Object.values(media.metrics ?? {}).some(value => value !== null))
      ? { imageUrl: media.imageUrl, caption: media.caption ?? null, publishedAt: media.publishedAt,
        metrics: media.metrics ?? null } : undefined;
    return [{ shortcode: node.code, type, url: `https://www.instagram.com/${type === 'reel' ? 'reel' : 'p'}/${node.code}/`,
      ...(preview ? { preview } : {}) }];
  });
}

export function extractHomeFeedLinks(payload: unknown): Link[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as { data?: Record<string, unknown> }).data;
  const feed = data?.xdt_api__v1__feed__timeline__connection as
    | { edges?: Array<{ node?: { media?: { code?: unknown; product_type?: unknown; link?: unknown }; explore_story?: { media?: { code?: unknown; product_type?: unknown; link?: unknown } } } }> }
    | undefined;
  if (!Array.isArray(feed?.edges)) return [];
  return feed.edges.flatMap(({ node }) => {
    const media = node?.media || node?.explore_story?.media;
    if (typeof media?.code !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(media.code)) return [];
    const type: Link['type'] = media.product_type === 'clips' ||
      (typeof media.link === 'string' && /\/reel\//.test(media.link)) ? 'reel' : 'post';
    return [{ shortcode: media.code, type, url: `https://www.instagram.com/${type === 'reel' ? 'reel' : 'p'}/${media.code}/` }];
  });
}
