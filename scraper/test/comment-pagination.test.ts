import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InstagramService } from '../src/instagram.service';
import type { MongoDatabaseService } from '../src/database.mongo.service';
import type { Page } from 'playwright';
import type { Comment, CommentsResult } from '../src/instagram.types';
import { AuthFailure } from '../src/auth-errors';

const parent = (replyCount: number | null = 0) => ({ pk: '100', text: 'Parent', child_comment_count: replyCount });
const reply = (id: string) => ({ pk: id, text: 'Reply', parent_comment_id: '100' });
const rootEnd = (comments: unknown[]) => ({ comments, has_more_comments: false, has_more_headload_comments: false });
const replyEnd = (comments: unknown[]) => ({ child_comments: comments,
  has_more_tail_child_comments: false, has_more_head_child_comments: false });

function fixture(payloads: Record<string, unknown>[]) {
  const stored = new Map<string, Comment>();
  const paths: string[] = [];
  let saved: CommentsResult | undefined;
  const database = {
    geography: async () => null,
    commentProgress: async () => ({ type: 'post', comments: [...stored.values()],
      coverage: saved?.coverage, repliesCoverage: saved?.repliesCoverage }),
    saveComments: async (_shortcode: string, comments: Comment[], result: CommentsResult) => {
      for (const comment of comments) stored.set(comment.id, comment);
      saved = structuredClone(result);
    },
  } as unknown as MongoDatabaseService;
  const service = new InstagramService(database);
  const page = { waitForTimeout: async () => undefined,
    evaluate: async (_callback: unknown, options: { path: string }) => {
      paths.push(options.path);
      const payload = payloads.shift();
      assert.ok(payload, 'unexpected request');
      return payload.httpError ? { status: payload.httpError, data: null } : { status: 200, data: payload };
    },
  } as unknown as Page;
  const collect = (limit = 100, resume = false): Promise<CommentsResult> =>
    (service as any).collectComments(page, 'test-app', 'Example1', limit, resume);
  return { collect, paths, saved: () => saved, refresh: () => { if (saved) {
    saved.coverage.status = 'partial'; saved.coverage.nextCursor = null; } } };
}

test('exhausted comments and replies complete with fewer results than reported', async () => {
  const run = fixture([rootEnd([parent(10)]), replyEnd([reply('101'), reply('102')])]);
  const result = await run.collect();
  assert.equal(result.partial, false);
  assert.equal(result.coverage.collected, 3);
  assert.equal(result.repliesCoverage.collected, 2);
  assert.equal(run.paths.length, 2);
});

test('reply pagination continues past the reported reply count until the last page', async () => {
  const run = fixture([rootEnd([parent(1)]), { child_comments: [reply('101')],
    has_more_tail_child_comments: true, next_max_id: 'next-page' }, replyEnd([reply('102')])]);
  const result = await run.collect();
  assert.equal(result.partial, false);
  assert.equal(result.comments.length, 3);
  assert.match(run.paths[2], /max_id=next-page/);
});

test('reply cursors survive collection budgets and resume on the next page', async () => {
  const run = fixture([rootEnd([parent(99)]), { child_comments: [reply('101')],
    has_more_tail_child_comments: true, next_max_id: 'page-two' }, replyEnd([reply('102')])]);
  assert.equal((await run.collect(1)).partial, true);
  assert.equal((await run.collect(1, true)).partial, true);
  assert.equal(run.saved()?.repliesCoverage.threads?.['100'].nextCursor, 'page-two');
  const final = await run.collect(1, true);
  assert.equal(final.partial, false);
  assert.equal(final.comments.length, 3);
  assert.match(run.paths[2], /max_id=page-two/);
  assert.equal(run.paths.filter(path => !path.includes('/child_comments/')).length, 1);
});

test('unknown reply counts are checked and an empty explicit last page completes', async () => {
  const run = fixture([rootEnd([parent(null)]), replyEnd([])]);
  assert.equal((await run.collect()).partial, false);
  assert.equal(run.paths.length, 2);
});

test('missing pagination and repeated reply cursors never mean completion', async () => {
  const missing = fixture([rootEnd([parent(1)]), { child_comments: [reply('101')], has_more_tail_child_comments: true }]);
  assert.equal((await missing.collect()).partial, true);
  assert.equal(missing.saved()?.repliesCoverage.reason, 'reply_pagination_not_exposed');
  const repeated = fixture([rootEnd([parent(1)]), { child_comments: [reply('101')], next_max_id: 'same',
    has_more_tail_child_comments: true }, { child_comments: [reply('101')], next_max_id: 'same', has_more_tail_child_comments: true }]);
  assert.equal((await repeated.collect()).partial, true);
  assert.equal(repeated.saved()?.repliesCoverage.reason, 'reply_pagination_stalled');
});

test('a root page with further pagination and an exhausted budget remains partial', async () => {
  const run = fixture([{ comments: [parent()], has_more_comments: false,
    has_more_headload_comments: true, next_min_id: 'root-two' }, rootEnd([])]);
  assert.equal((await run.collect(1)).partial, true);
  assert.equal((await run.collect(1, true)).partial, false);
  assert.match(run.paths[1], /min_id=root-two/);
});

test('rate limiting during replies preserves progress and cannot finalize a publication', async () => {
  const run = fixture([rootEnd([parent(1)]), { httpError: 429 }]);
  await assert.rejects(run.collect(), error => error instanceof AuthFailure);
  assert.equal(run.saved()?.partial, true);
  assert.equal(run.saved()?.coverage.collected, 1);
});

test('a remaining root cursor is followed when only one pagination flag is false', async () => {
  const run = fixture([{ comments: [parent()], has_more_comments: false, next_min_id: 'more' }, rootEnd([])]);
  assert.equal((await run.collect()).partial, false);
  assert.equal(run.paths.length, 2);
  assert.match(run.paths[1], /min_id=more/);
});

test('known comments on consecutive pages do not stop discovery while the cursor advances', async () => {
  const run = fixture([...Array.from({ length: 6 }, (_, i) => ({ comments: [parent()],
    has_more_comments: true, next_min_id: `cursor-${i}` })), rootEnd([parent(), { pk: '200', text: 'New', child_comment_count: 0 }])]);
  const result = await run.collect();
  assert.equal(run.paths.length, 7);
  assert.equal(result.coverage.status, 'complete');
  assert.equal(result.coverage.nextCursor, null);
  assert.equal(result.comments.length, 2);
});

test('a long comment thread yields after eight pages and resumes from its saved cursor', async () => {
  const pages = Array.from({ length: 9 }, (_, i) => ({ comments: [parent()],
    has_more_comments: true, next_min_id: `cursor-${i}` }));
  const run = fixture([...pages, rootEnd([])]);
  const first = await run.collect(100);
  assert.equal(first.partial, true);
  assert.equal(run.paths.length, 8);
  assert.equal(first.coverage.nextCursor, 'cursor-7');
  const next = await run.collect(100, true);
  assert.equal(next.partial, false);
  assert.match(run.paths[8], /min_id=cursor-7/);
});

test('finishing each reply thread still consumes the shared eight-request turn and resumes remaining parents', async () => {
  const parents = Array.from({ length: 20 }, (_, i) => ({ pk: String(100 + i), text: 'Parent', child_comment_count: 1 }));
  const run = fixture([rootEnd(parents), ...parents.map((p, i) => replyEnd([
    { pk: String(1000 + i), text: 'Reply', parent_comment_id: p.pk },
  ]))]);
  const first = await run.collect(100);
  assert.equal(run.paths.length, 8, 'one root page plus seven completed reply threads must yield');
  assert.equal(first.partial, true);
  const second = await run.collect(100, true);
  assert.equal(run.paths.length, 16);
  assert.match(run.paths[8], /\/107\/child_comments\//, 'resume the next parent, not the first one');
  assert.equal(second.partial, true);
  assert.equal((await run.collect(100, true)).partial, false);
  assert.equal(run.paths.length, 21);
});


test('a changed reply counter reopens only that thread after a metric divergence', async () => {
  const run = fixture([rootEnd([parent(1)]), replyEnd([reply('101')]),
    rootEnd([parent(2)]), replyEnd([reply('101'), reply('102')])]);
  assert.equal((await run.collect()).partial, false);
  run.refresh();
  const result = await run.collect(100, true);
  assert.equal(result.partial, false);
  assert.equal(result.comments.length, 3);
  assert.equal(run.paths.length, 4);
});

test('explicitly exhausted embedded reply connection avoids a duplicate request', async () => {
  const run = fixture([rootEnd([{ ...parent(1), edge_threaded_comments: {
    count: 1, page_info: { has_next_page: false }, edges: [{ node: reply('101') }],
  } }])]);
  const result = await run.collect();
  assert.equal(result.partial, false);
  assert.equal(result.comments.length, 2);
  assert.equal(run.paths.length, 1);
});

test('matching embedded reply count without an end marker still checks pagination', async () => {
  const run = fixture([rootEnd([{ ...parent(1), edge_threaded_comments: {
    count: 1, edges: [{ node: reply('101') }],
  } }]), replyEnd([reply('101')])]);
  assert.equal((await run.collect()).partial, false);
  assert.equal(run.paths.length, 2);
});
