import type { Profile } from './instagram.types';
import { publicationReady } from './publication-readiness';
import { comparePostMetrics } from './post-mapping';

type PostState = { shortcode: string; type: 'post' | 'reel'; media?: { imageUrl?: string | null; fetchedAt?: string;
  metrics?: { commentCount?: number | null } };
  preview?: { metrics?: { commentCount?: number | null } | null };
  lastSeen?: string;
  coverage?: { comments?: { status?: 'complete' | 'partial' | 'unavailable'; collected?: number;
    nextCursor?: string | null }; replies?: { status?: 'complete' | 'partial' | 'unavailable' } };
  collectedCommentCount?: number;
  collectionFinalizedAt?: string; collectionFailedAt?: string; refreshRequestedAt?: string | null;
  collectionRetryAt?: string | null;
  publishedSnapshot?: unknown; isDeleted?: boolean };

export function nextProfilePublication(links: Profile['links'], posts: PostState[], allowNew = true) {
  const byCode = new Map(posts.map(post => [post.shortcode, post]));
  const seen = new Set<string>();
  let refresh: { kind: 'post' | 'reel' | 'comments'; target: string } | null = null;
  // Finish the initial mapping before revisiting publications already published.
  // Each pass still completes one publication (including replies) before advancing.
  for (const link of links) {
    if (seen.has(link.shortcode)) continue;
    seen.add(link.shortcode);
    const post = byCode.get(link.shortcode);
    if (post?.isDeleted) continue;
    const ready = post && publicationReady(post, post.collectedCommentCount ?? 0);
    // Do not retry an unavailable counter on every queue tick. A newer profile
    // observation is needed before a finalized publication is refreshed again.
    const metricsChanged = Boolean(post?.lastSeen && (!post.collectionFinalizedAt ||
      post.lastSeen > post.collectionFinalizedAt) &&
      comparePostMetrics(post.media?.metrics, post.preview?.metrics).differences.length > 0);
    if (post?.collectionFinalizedAt && ready && !post.refreshRequestedAt && !metricsChanged) continue;
    if (post?.collectionRetryAt && post.collectionRetryAt > new Date().toISOString()) continue;
    if (!post && !allowNew) continue;
    const mediaCurrent = !post?.refreshRequestedAt || Boolean(post.media?.fetchedAt &&
      post.media.fetchedAt >= post.refreshRequestedAt);
    const next = { kind: post?.media?.imageUrl && mediaCurrent && !metricsChanged ? 'comments' as const : link.type,
      target: link.shortcode };
    if (post?.publishedSnapshot || post?.collectionFinalizedAt && ready) {
      refresh ??= next;
      continue;
    }
    return next;
  }
  return refresh;
}
