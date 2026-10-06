import type { CollectionCoverage, Media } from './instagram.types';

export type PublishedSnapshot = {
  media: Media;
  coverage: Record<string, CollectionCoverage>;
  collectedCommentCount: number;
  publishedAt: string;
};

export function publicationVisible(post: { collectionFinalizedAt?: string; publishedSnapshot?: PublishedSnapshot | null; mappingCheckpoint?: { status?: string } | null }): boolean {
  return Boolean(post.mappingCheckpoint?.status === 'complete' || post.publishedSnapshot || post.collectionFinalizedAt);
}

export type PublicationState = {
  media?: { imageUrl?: string | null; metrics?: { commentCount?: number | null } | null } | null;
  coverage?: { comments?: Partial<Pick<CollectionCoverage, 'status' | 'collected'>>;
    replies?: Partial<Pick<CollectionCoverage, 'status'>> } | null;
};

export function publicationReady(post: PublicationState, storedComments: number): boolean {
  // Reported counters can include comments the endpoint does not expose. Completion
  // depends on exhausting both paginations and persisting what was actually read.
  return Boolean(post.media?.imageUrl && post.media.metrics &&
    post.coverage?.comments?.status === 'complete' && post.coverage?.replies?.status === 'complete' &&
    storedComments >= (post.coverage.comments.collected ?? 0));
}
