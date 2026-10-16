export type OfficialComment = { id: string; mediaId: string; shortcode: string | null; caption: string; text: string; username: string | null; createdAt: string; likes: number | null; parentId: string | null };
export type OfficialComments = { status: 'available' | 'partial' | 'permission_required' | 'unavailable'; comments: OfficialComment[]; publications: number; fetchedAt: string };
type RawComment = { id: string; text?: string; timestamp?: string; from?: { username?: string }; like_count?: number; replies?: Edge<RawComment> };
type Edge<Item> = { data?: Item[]; paging?: { next?: string; cursors?: { after?: string } } };
type Graph = <Result>(path: string, parameters: Record<string, string>, signal?: AbortSignal) => Promise<Result>;
const fields = 'id,text,timestamp,from,like_count';
/** Reads only media enumerated from the authorized Instagram account. Never follows upstream URLs. */
export async function readOfficialComments(graph: Graph, instagramId: string, from: number, to: number): Promise<OfficialComments> {
  const signal = AbortSignal.timeout(35_000), comments = new Map<string, OfficialComment>();
  const media = await graph<Edge<{ id: string; caption?: string; permalink?: string }>>(`${instagramId}/media`, { fields: 'id,caption,permalink', limit: '100' }, signal);
  let partial = !!media.paging?.next, scanned = 0;
  const posts = (media.data || []).filter(post => /^\d{1,40}$/.test(post.id));
  const add = (row: RawComment, post: typeof posts[number], parentId: string | null) => {
    scanned++;
    const at = Date.parse(row.timestamp || '');
    if (!/^\d{1,40}$/.test(row.id) || !Number.isFinite(at) || at < from || at > to || comments.has(row.id)) return;
    let shortcode: string | null = null;
    try { const url = new URL(post.permalink || ''); if (['instagram.com', 'www.instagram.com'].includes(url.hostname)) shortcode = /^\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname)?.[1] || null; } catch { /* A permalink is optional. */ }
    comments.set(row.id, { id: row.id, mediaId: post.id, shortcode, caption: (post.caption || '').slice(0, 5000), text: (row.text || '').slice(0, 10000),
      username: row.from?.username || null, createdAt: new Date(at).toISOString(), likes: typeof row.like_count === 'number' ? row.like_count : null, parentId });
  };
  const edge = async (path: string, post: typeof posts[number], parentId: string | null, initial?: Edge<RawComment>) => {
    let cursor: string | undefined, result = initial;
    for (let page = 0; page < 20; page++) {
      if (scanned >= 5000 || signal.aborted) { partial = true; return; }
      result ??= await graph<Edge<RawComment>>(path, { fields: parentId ? fields : `${fields},replies.limit(100){${fields}}`, limit: '100', ...(cursor ? { after: cursor } : {}) }, signal);
      for (const row of result.data || []) {
        if (scanned >= 5000) { partial = true; break; }
        add(row, post, parentId);
        if (!parentId && row.replies && /^\d{1,40}$/.test(row.id)) await edge(`${row.id}/replies`, post, row.id, row.replies);
      }
      if (!result.paging?.next) return;
      cursor = result.paging.cursors?.after;
      if (!cursor || cursor.length > 2048) { partial = true; return; }
      result = undefined;
    }
    partial = true;
  };
  for (let offset = 0; offset < posts.length; offset += 3) {
    if (scanned >= 5000 || signal.aborted) { partial = true; break; }
    await Promise.all(posts.slice(offset, offset + 3).map(post => edge(`${post.id}/comments`, post, null)));
  }
  return { status: partial ? 'partial' : 'available', comments: [...comments.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), publications: posts.length, fetchedAt: new Date().toISOString() };
}
