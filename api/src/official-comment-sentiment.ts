import type { Db } from 'mongodb';
import { decryptJevKey } from './jev-credentials';
import { processEvidence, type PeriodAnalysis } from './jev-period-analysis';
import type { MetaComments } from './official-comments';
export async function officialCommentSentiment(database: Db, workspaceId: string, username: string, data: MetaComments, from: string, to: string) {
  const comments = data.comments.filter(comment => comment.username?.toLowerCase() !== username.toLowerCase());
  const result: PeriodAnalysis = { status: 'processing', from, to, total: Math.min(comments.length, 1000), processed: 0,
    sentiment: { positive: 0, neutral: 0, negative: 0, unclear: 0 }, signals: { pricing: 0, booking: 0, contact: 0, intent: 0, uncertain: 0 }, comments: [] };
  const coverage = comments.length > 1000 || data.status === 'partial' ? 'partial' as const : 'available' as const;
  if (data.status === 'permission_required' || data.status === 'unavailable') return { ...result, status: 'failed', coverage, sourceTotal: comments.length };
  if (!comments.length) return { ...result, status: 'completed', coverage, sourceTotal: 0 };
  try {
    const configured = await database.collection<{ _id: string; encrypted?: Parameters<typeof decryptJevKey>[0] }>('settings').findOne({ _id: 'jev_credentials' });
    const key = configured?.encrypted ? decryptJevKey(configured.encrypted) : process.env.TYPESAFE_API_KEY;
    if (!key) return { ...result, status: 'not_configured', coverage, sourceTotal: comments.length };
    const evidence = { comments: comments.slice(0, 1000).map(comment => ({ _id: comment.id, text: comment.text, eventAt: new Date(comment.createdAt), shortcode: comment.mediaId,
      context: [{ media: { caption: comment.caption } }], parent: comment.parentId ? [{ text: data.comments.find(parent => parent.id === comment.parentId)?.text || '' }] : [] })),
      metrics: [], posts: [], profileContext: undefined, facts: null };
    await processEvidence(key, evidence, result, database.collection('official_comment_analysis'), `official-audience:${workspaceId}:${username}`);
  } catch { result.status = 'failed'; result.error = 'Não foi possível analisar os comentários.'; }
  return { ...result, coverage, sourceTotal: comments.length };
}
