import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mappingRetry } from '../src/mapping-retry';
import type { CommentsResult } from '../src/instagram.types';

const partial = (): CommentsResult => ({ shortcode: 'DbHD1yYhLfu', comments: [], partial: true,
  coverage: { status: 'complete', collected: 202, nextCursor: null, reason: null },
  repliesCoverage: { status: 'partial', collected: 10, nextCursor: null, reason: null,
    threads: { parent: { complete: false, nextCursor: null, cursorName: 'max_id' } } } });

test('202 of 205 unchanged comments backs off across rounds without marking completion', () => {
  const result = partial(); let state = mappingRetry(result, 205);
  assert.equal(state.delaySeconds, 300);
  for (const delay of [600, 1200, 2400, 4800, 9600, 19200, 21600, 21600]) {
    state = mappingRetry(result, 205, state);
    assert.equal(state.delaySeconds, delay);
  }
  assert.equal(result.repliesCoverage.status, 'partial');
  assert.equal(mappingRetry(result, 206, state).stalledAttempts, 0);
  result.repliesCoverage.collected++;
  assert.equal(mappingRetry(result, 205, state).stalledAttempts, 0);
});

test('advancing cursors resume immediately, a repeated cursor backs off, ordering does not reset it', () => {
  const result = partial(); result.coverage.nextCursor = 'page2';
  const first = mappingRetry(result, 205);
  assert.equal(first.delaySeconds, 0);
  const stalled = mappingRetry(result, 205, first);
  assert.equal(stalled.delaySeconds, 600);
  result.coverage.nextCursor = 'page3';
  assert.equal(mappingRetry(result, 205, stalled).delaySeconds, 0);
});
