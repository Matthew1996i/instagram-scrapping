import type { Collection, Document } from 'mongodb';
import { createdAtWindow, type AudienceRange } from './profile-audience';

export type QuestionRoot = { _id: unknown; shortcode: string; eventAt: Date; responders?: string[]; question?: boolean };
type Reader = { collection<T extends Document = Document>(name: string): Collection<T> };

/** Fetch replies once using the existing shortcode index, instead of a lookup per question. */
export async function questionResponses(database: Reader, username: string, range: AudienceRange, roots: QuestionRoot[]) {
  if (!roots.length) return { total: 0, answered: 0, responseMinutes: null, replies: 0, answeredComments: 0, comments: 0, evidence: [] };
  const replies = await database.collection('comments').aggregate([
    { $match: createdAtWindow(range, { shortcode: { $in: [...new Set(roots.map(root => root.shortcode))] },
      parentId: { $ne: null }, isPlaceholder: false, isDeleted: { $ne: true },
      $expr: { $in: [{ $toLower: { $ifNull: ['$username', '$author.username'] } },
        [...new Set(roots.flatMap(root => root.responders ?? [username.toLowerCase()]))]] } }) },
    { $set: { replyAt: { $convert: { input: '$createdAt', to: 'date', onError: null, onNull: null } } } },
    { $match: { replyAt: { $gte: range.from, $lte: range.to } } },
    { $project: { parentId: 1, shortcode: 1, replyAt: 1, text: 1, person: { $toLower: { $ifNull: ['$username', '$author.username'] } } } },
  ]).toArray();
  const publicComments = new Map(roots.map(root => [`${String(root._id)}:${root.shortcode}`, root]));
  const responseById = new Map(replies.map(reply => [`${String(reply._id)}:${reply.shortcode}`, reply]));
  const byParent = new Map<string, typeof replies>();
  for (const reply of replies) {
    let id = `${String(reply.parentId)}:${reply.shortcode}`;
    const visited = new Set<string>();
    while (!publicComments.has(id) && responseById.has(id) && !visited.has(id)) {
      visited.add(id); const parent = responseById.get(id)!;
      if (parent.replyAt > reply.replyAt) break;
      id = `${String(parent.parentId)}:${parent.shortcode}`;
    }
    const group = byParent.get(id) ?? [];
    group.push(reply); byParent.set(id, group);
  }
  const minutes: number[] = [];
  const evidence: Array<{ id: string; shortcode: string; question: boolean; replies: number; responseMinutes: number | null;
    responses: Array<{ id: string; username: string; text: string; createdAt: string }> }> = [];
  let answered = 0, responseCount = 0;
  for (const root of roots) {
    const responses = (byParent.get(`${String(root._id)}:${root.shortcode}`) ?? [])
      .filter(reply => (root.responders ?? [username.toLowerCase()]).includes(reply.person) && reply.replyAt >= root.eventAt);
    const candidates = responses.map(reply => new Date(reply.replyAt).valueOf());
    evidence.push({ id: String(root._id), shortcode: root.shortcode, question: root.question !== false,
      replies: candidates.length, responseMinutes: candidates.length ? (Math.min(...candidates) - new Date(root.eventAt).valueOf()) / 60000 : null,
      responses: responses.map(reply => ({ id: String(reply._id), username: reply.person, text: String(reply.text ?? ''), createdAt: new Date(reply.replyAt).toISOString() })) });
    if (candidates.length) {
      minutes.push((Math.min(...candidates) - new Date(root.eventAt).valueOf()) / 60000);
      responseCount += candidates.length;
      if (root.question !== false) answered++;
    }
  }
  return { total: roots.filter(root => root.question !== false).length, answered,
    replies: responseCount, answeredComments: minutes.length, comments: roots.length,
    responseMinutes: minutes.length ? minutes.reduce((sum, value) => sum + value, 0) / minutes.length : null, evidence };
}
