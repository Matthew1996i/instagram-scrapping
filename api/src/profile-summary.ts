import type { Media } from './instagram.types';

export const profileSummaryProjection = { title: 1, description: 1, biography: 1, externalUrl: 1,
  category: 1, fullName: 1, isVerified: 1, isPrivate: 1, imageUrl: 1, fetchedAt: 1,
  discoveryComplete: 1, counts: 1 };
export const postSummaryProjection = { shortcode: 1, type: 1, url: 1, firstSeen: 1, lastSeen: 1,
  isDeleted: 1, deletedAt: 1, preview: 1, collectionFinalizedAt: 1,
  'mappingCheckpoint.status': 1, 'coverage.comments.status': 1, 'coverage.replies.status': 1,
  ...Object.fromEntries(['media', 'publishedSnapshot.media'].flatMap(prefix =>
    ['imageUrl', 'title', 'caption', 'publishedAt', 'metrics'].map(field => [`${prefix}.${field}`, 1]))) };

export function summaryMedia(media?: Partial<Media> | null) {
  return media ? { imageUrl: media.imageUrl ?? null, title: media.title?.slice(0, 180) ?? null,
    caption: media.caption?.slice(0, 360) ?? null, publishedAt: media.publishedAt ?? null,
    metrics: media.metrics ?? null } : null;
}
