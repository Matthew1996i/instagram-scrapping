import test from 'node:test';
import assert from 'node:assert/strict';
import { readOfficialComments } from '../src/official-comments';
test('reads comments and paginated replies only from the authorized account media, filtering by comment date', async () => {
  const paths: string[] = [];
  const graph = async <Result>(path: string, parameters: Record<string, string>) => {
    paths.push(path);
    if (path === '44/media') return { data: [{ id: '100', caption: 'Post' }] } as Result;
    if (path === '100/comments') return { data: [{ id: '1', timestamp: '2026-10-10T12:00:00Z', text: 'Great', from: { username: 'reader' }, replies: {
      data: [{ id: '2', timestamp: '2026-10-10T13:00:00Z', text: 'Reply' }], paging: { next: 'https://untrusted.test/', cursors: { after: 'cursor' } },
    } }, { id: '4', timestamp: '2025-01-01T00:00:00Z' }] } as Result;
    assert.equal(path, '1/replies'); assert.equal(parameters.after, 'cursor');
    return { data: [{ id: '3', timestamp: '2026-10-11T12:00:00Z', text: 'Reply two' }] } as Result;
  };
  const result = await readOfficialComments(graph, '44', Date.parse('2026-10-09'), Date.parse('2026-10-16'));
  assert.equal(result.status, 'available'); assert.equal(result.comments.length, 3);
  assert.equal(result.comments.find(row => row.id === '2')?.parentId, '1');
  assert.equal(result.comments.find(row => row.id === '1')?.username, 'reader');
  assert.deepEqual(paths, ['44/media', '100/comments', '1/replies']);
});
test('does not claim complete coverage when the media edge has more publications', async () => {
  const result = await readOfficialComments(async <Result>() => ({ data: [], paging: { next: 'unused' } }) as Result, '44', 0, Date.now());
  assert.equal(result.status, 'partial');
});
