import type { ProfileAudience } from '@/services/profiles/profiles.types';
import type { ConnectedComment, CommentSentiment } from '@/services/connections/comments.types';
const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
export function officialCommentAudience(username: string, comments: ConnectedComment[], from: string, to: string, analysis?: CommentSentiment): ProfileAudience {
  const received = comments.filter(comment => comment.username?.toLowerCase() !== username.toLowerCase());
  const people = new Map<string, Set<string>>(), heatmap = new Map<string, { day: number; hour: number; count: number }>();
  for (const comment of received) {
    if (comment.username) { const posts = people.get(comment.username.toLowerCase()) || new Set<string>(); posts.add(comment.mediaId); people.set(comment.username.toLowerCase(), posts); }
    const parts = clock.formatToParts(new Date(comment.createdAt));
    const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.find(part => part.type === 'weekday')!.value) + 1;
    const hour = Number(parts.find(part => part.type === 'hour')!.value), key = `${day}:${hour}`;
    const cell = heatmap.get(key) || { day, hour, count: 0 }; cell.count++; heatmap.set(key, cell);
  }
  const classified = new Map(analysis?.comments?.map(comment => [comment.id, comment]));
  const evidence = received.map(comment => {
    const responses = comments.filter(reply => reply.parentId === comment.id && reply.username?.toLowerCase() === username.toLowerCase()).map(reply => ({ id: reply.id, username: reply.username!, text: reply.text, createdAt: reply.createdAt }));
    const first = responses.map(reply => (Date.parse(reply.createdAt) - Date.parse(comment.createdAt)) / 60000).filter(delay => delay >= 0).sort((a, b) => a - b)[0];
    return { id: comment.id, shortcode: comment.shortcode || '', question: classified.get(comment.id)?.purpose === 'question' || /\?|\b(como|quanto|onde|qual|quais|posso|pode)\b/i.test(comment.text), replies: responses.length, responseMinutes: first ?? null, responses };
  });
  const questions = evidence.filter(item => item.question), answered = questions.filter(item => item.responses.length), responseTimes = evidence.flatMap(item => item.responseMinutes === null ? [] : [item.responseMinutes]);
  const dates = received.map(comment => comment.createdAt).sort();
  return { cacheScope: `meta:${username}`, from, to, timezone: 'America/Sao_Paulo', analysis,
    comments: received.map(comment => ({ id: comment.id, username: comment.username || '', text: comment.text, createdAt: comment.createdAt, shortcode: comment.shortcode || '' })),
    heatmap: [...heatmap.values()], people: { unique: people.size, recurrent: [...people.values()].filter(posts => posts.size > 1).length },
    totals: { comments: received.length, posts: new Set(received.map(comment => comment.mediaId)).size, first: dates[0] || null, last: dates.at(-1) || null,
      intent: analysis?.signals.intent || 0, pricing: analysis?.signals.pricing || 0, booking: analysis?.signals.booking || 0, contact: analysis?.signals.contact || 0 },
    questions: { total: questions.length, answered: answered.length, comments: received.length, replies: evidence.reduce((sum, item) => sum + item.replies, 0),
      answeredComments: evidence.filter(item => item.responses.length).length, responseMinutes: responseTimes.length ? responseTimes.reduce((sum, value) => sum + value, 0) / responseTimes.length : null, evidence } };
}
