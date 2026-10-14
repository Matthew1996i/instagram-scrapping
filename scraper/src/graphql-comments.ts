import { PUBLICATION_REQUEST_CONCURRENCY } from './publication-batch-queue';
import { positiveInteger } from './config';
import { ContentUnavailable, type InstagramApi } from './instagram-content';
import { count, object, parseComment } from './engagement-parser';
import type { Comment, CommentsResult, Media } from './instagram.types';

/** Cursor state is specific to GraphQL; never consumes a REST cursor. */
export async function collectGraphqlComments(api: InstagramApi, media: Media,
  previous: { comments: Comment[]; coverage?: CommentsResult['coverage']; repliesCoverage?: CommentsResult['repliesCoverage'] },
  save: (result: CommentsResult) => Promise<void>): Promise<CommentsResult> {
  if (!api.graphql) throw new ContentUnavailable('graphql_transport_unavailable');
  const shortcode = media.shortcode;
  const resume = previous.coverage?.transport === 'graphql' &&
    Boolean(previous.coverage.nextCursor || previous.coverage.paginationComplete && previous.repliesCoverage?.status !== 'complete');
  const comments = new Map<string, Comment>((resume ? previous.comments : []).map(c => [c.id, c]));
  const replyCounts = new Map<string, number>();
  for (const comment of comments.values()) if (comment.parentId)
    replyCounts.set(comment.parentId, (replyCounts.get(comment.parentId) ?? 0) + 1);
  const threads = resume ? structuredClone(previous.repliesCoverage?.threads ?? {}) : {};
  let after: string | null = resume ? previous.coverage?.nextCursor ?? null : null;
  let parentsDone = resume && previous.coverage?.paginationComplete === true;
  let reported = resume ? previous.coverage?.reportedCount ?? null : null;
  let remaining = Math.min(8, positiveInteger(process.env.GRAPHQL_MAX_PAGES_PER_POST, 8, 'GRAPHQL_MAX_PAGES_PER_POST'));
  let reason: string | null = null;
  let saveTail: Promise<void> = Promise.resolve();
  const persist = () => {
    const result = snapshot();
    saveTail = saveTail.then(() => save(result));
    return saveTail;
  };
  const cursors = new Set<string>();
  const query = async (operation: 'post_comments' | 'comment_replies', variables: Record<string, unknown>) => {
    remaining--;
    return api.graphql!(operation, variables);
  };
  const add = (raw: unknown, parentId: string | null = null) => {
    const parsed = parseComment(raw, parentId, shortcode);
    if (parsed) {
      if (!comments.has(parsed.id) && parsed.parentId)
        replyCounts.set(parsed.parentId, (replyCounts.get(parsed.parentId) ?? 0) + 1);
      comments.set(parsed.id, parsed);
    }
    return parsed;
  };
  const snapshot = (): CommentsResult => {
    const replies = [...comments.values()].filter(c => c.parentId).length;
    const parents = [...comments.values()].filter(c => !c.parentId);
    const repliesDone = parentsDone && parents.every(c => threads[c.id]?.complete !== false);
    const replyCountMismatch = parents.some(c => (c.replyCount ?? 0) > (replyCounts.get(c.id) ?? 0));
    const expected = media.metrics?.commentCount ?? null;
    const mismatch = parentsDone && repliesDone &&
      (replyCountMismatch || reported !== null && comments.size !== reported || expected !== null && comments.size !== expected);
    // Coverage describes exhausting the exposed connections, not access to hidden/deleted comments.
    // Keep the discrepancy explicit without making a finished pagination block publication forever.
    const complete = parentsDone && repliesDone;
    return { shortcode, comments: [...comments.values()],
      coverage: { status: complete ? 'complete' : comments.size ? 'partial' : 'unavailable',
        collected: comments.size, nextCursor: after, transport: 'graphql', reportedCount: reported,
        paginationComplete: parentsDone, reason: mismatch ? 'graphql_comment_count_mismatch' : complete ? null : reason ?? 'graphql_pagination_pending' },
      repliesCoverage: { status: repliesDone ? 'complete' : 'partial', collected: replies,
        nextCursor: null, threads: structuredClone(threads), transport: 'graphql',
        reason: repliesDone ? replyCountMismatch ? 'graphql_reply_count_mismatch' : null : reason ?? 'graphql_replies_pending' },
      partial: !complete || mismatch, finalSnapshot: complete && !resume && !mismatch };
  };
  try {
    while (!parentsDone && remaining > 0) {
      const payload = await query('post_comments', { shortcode, first: 50, after });
      const connection = payload.data?.shortcode_media?.edge_media_to_parent_comment;
      if (!Array.isArray(connection?.edges)) throw new ContentUnavailable('graphql_comments_not_exposed');
      reported = count(connection.count) ?? reported;
      for (const edge of connection.edges) {
        const parent = add(edge.node);
        if (!parent) continue;
        const children = object(edge.node.edge_threaded_comments);
        for (const child of children.edges ?? []) add(child.node, parent.id);
        const loaded = replyCounts.get(parent.id) ?? 0;
        threads[parent.id] = { complete: loaded >= (parent.replyCount ?? 0) && children.page_info?.has_next_page !== true,
          nextCursor: null, cursorName: 'max_id' };
      }
      parentsDone = connection.page_info?.has_next_page === false;
      const next = connection.page_info?.end_cursor;
      after = parentsDone ? null : typeof next === 'string' && next ? next : null;
      if (!parentsDone && (!after || cursors.has(after))) {
        reason = after ? 'graphql_pagination_stalled' : 'graphql_cursor_missing';
        await persist(); break;
      }
      if (after) cursors.add(after);
      await persist();
    }
    if (parentsDone) {
      const pendingReplies = [...comments.values()].filter(c => !c.parentId && threads[c.id]?.complete !== true);
      let position = 0;
      let failed = false;
      const worker = async () => {
        while (!failed && position < pendingReplies.length && remaining > 0) {
          const parent = pendingReplies[position++];
          const thread = threads[parent.id] ??= { complete: false, nextCursor: null, cursorName: 'max_id' };
          const seen = new Set<string>();
          while (!failed && !thread.complete && remaining > 0) {
            const payload = await query('comment_replies', { comment_id: parent.id, first: 50, after: thread.nextCursor });
            const connection = payload.data?.comment?.edge_threaded_comments;
            if (!Array.isArray(connection?.edges)) throw new ContentUnavailable('graphql_replies_not_exposed');
            for (const child of connection.edges) add(child.node, parent.id);
            const next = connection.page_info?.end_cursor;
            thread.complete = connection.page_info?.has_next_page === false;
            thread.nextCursor = thread.complete ? null : typeof next === 'string' && next ? next : null;
            if (!thread.complete && (!thread.nextCursor || seen.has(thread.nextCursor))) {
              reason = thread.nextCursor ? 'graphql_reply_pagination_stalled' : 'graphql_reply_cursor_missing';
              await persist(); break;
            }
            if (thread.nextCursor) seen.add(thread.nextCursor);
            await persist();
          }
        }
      };
      // Cursors within one thread remain sequential; independent threads share the global HTTP limit.
      const results = await Promise.allSettled(Array.from({ length: Math.min(PUBLICATION_REQUEST_CONCURRENCY, pendingReplies.length) },
        () => worker().catch(error => { failed = true; throw error; })));
      const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      if (rejected) throw rejected.reason;
    }
    if (remaining <= 0 && snapshot().coverage.status !== 'complete') reason = 'turn_budget_exhausted';
  } catch (error) {
    if (!(error instanceof ContentUnavailable)) {
      await persist();
      throw error; // Rate limits and session expiry must reach the shared account gate.
    }
    reason = error.reason;
  }
  const result = snapshot();
  await saveTail;
  await save(result);
  return result;
}
