import { BadRequestException } from '@nestjs/common';
import type { Collection, Document } from 'mongodb';
import { questionResponses, type QuestionRoot } from './question-responses';

type Reader = { collection<T extends Document = Document>(name: string): Collection<T> };
export type AudienceRange = { from: Date; to: Date };
export const audienceTimezone = 'America/Sao_Paulo';
export const intentPatterns = {
  pricing: '\\b(pre[cç]o|valor|quanto custa|or[cç]amento)\\b',
  booking: '\\b(agendar|agendamento|consulta|comprar|compra|pedido|encomenda)\\b',
  contact: '\\b(whatsapp|contato|telefone|endere[cç]o|onde fica|localiza[cç][aã]o)\\b',
};
const calendarFormat = new Intl.DateTimeFormat('en-CA', { timeZone: audienceTimezone,
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  second: '2-digit', hourCycle: 'h23' });
const calendarTime = (date: Date) => {
  const parts = new Map(calendarFormat.formatToParts(date).map(part => [part.type, part.value]));
  return new Date(Date.UTC(Number(parts.get('year')), Number(parts.get('month')) - 1,
    Number(parts.get('day')), Number(parts.get('hour')), Number(parts.get('minute')),
    Number(parts.get('second')), date.getUTCMilliseconds()));
};
export function audienceRange(from?: string, to?: string, comparisonTo?: string): AudienceRange {
  const start = new Date(from || ''), end = new Date(to || '');
  if (!Number.isFinite(start.valueOf()) || !Number.isFinite(end.valueOf()) || start > end)
    throw new BadRequestException('Selecione um período válido de até 1 ano.');
  if (comparisonTo) {
    const current = audienceRange(new Date(end.valueOf() + 1).toISOString(), comparisonTo);
    if (end.valueOf() - start.valueOf() !== current.to.valueOf() - current.from.valueOf())
      throw new BadRequestException('O período de comparação deve ter a mesma duração.');
    return { from: start, to: end };
  }
  const localStart = calendarTime(start), limit = new Date(localStart);
  limit.setUTCDate(1);
  limit.setUTCFullYear(limit.getUTCFullYear() + 1);
  const lastDay = new Date(Date.UTC(limit.getUTCFullYear(), limit.getUTCMonth() + 1, 0)).getUTCDate();
  limit.setUTCDate(Math.min(localStart.getUTCDate(), lastDay));
  if (calendarTime(end).valueOf() > limit.valueOf())
    throw new BadRequestException('Selecione um período de até 1 ano.');
  return { from: start, to: end };
}
// Captures persist ISO date strings. A conservative day window also supports offsets
// and legacy BSON dates; eventAt below applies the exact inclusive range afterward.
export const createdAtWindow = (range: AudienceRange, scope: Document = {}): Document => ({ $or: [
  { ...scope, createdAt: { $gte: new Date(range.from.valueOf() - 86400000).toISOString().slice(0, 10),
    $lt: new Date(range.to.valueOf() + 2 * 86400000).toISOString().slice(0, 10) } },
  { ...scope, createdAt: { $gte: range.from, $lte: range.to } },
] });
export function audiencePipeline(username: string, range: AudienceRange): Document[] {
  const date = (field: string) => ({ $convert: { input: field, to: 'date', onError: null, onNull: null } });
  return [
    { $match: createdAtWindow(range, { sourceKeys: `profile:${username}`, isPlaceholder: false, isDeleted: { $ne: true } }) },
    { $set: { eventAt: date('$createdAt'), person: { $toLower: { $ifNull: ['$username', '$author.username'] } },
      text: { $ifNull: ['$text', ''] } } },
    { $match: { eventAt: { $gte: range.from, $lte: range.to }, person: { $nin: [username.toLowerCase(), '', null] } } },
    { $lookup: { from: 'posts', localField: 'shortcode', foreignField: '_id', as: 'post',
      pipeline: [{ $match: { sourceKeys: `profile:${username}`, isDeleted: { $ne: true } } },
        { $project: { _id: 1, owner: { $ifNull: ['$publishedSnapshot.media.owner.username',
          { $ifNull: ['$media.owner.username', '$preview.owner.username'] }] } } }] } },
    { $match: { 'post.0': { $exists: true }, $expr: { $not: { $in: ['$person',
      { $map: { input: '$post', as: 'item', in: { $toLower: { $ifNull: ['$$item.owner', ''] } } } }] } } } },
    { $set: { ...Object.fromEntries(Object.entries(intentPatterns).map(([key, regex]) =>
      [key, { $regexMatch: { input: '$text', regex, options: 'i' } }])), question: {
        $regexMatch: { input: '$text', regex: '\\?|\\b(como|quanto|onde|qual|quais|posso|pode)\\b', options: 'i' } } } },
    { $set: { intent: { $or: ['$pricing', '$booking', '$contact'] } } },
    { $facet: {
      heatmap: [{ $group: { _id: { day: { $isoDayOfWeek: { date: '$eventAt', timezone: audienceTimezone } },
        hour: { $hour: { date: '$eventAt', timezone: audienceTimezone } } }, count: { $sum: 1 } } },
        { $project: { _id: 0, day: '$_id.day', hour: '$_id.hour', count: 1 } }, { $sort: { day: 1, hour: 1 } }],
      people: [{ $group: { _id: '$person', comments: { $sum: 1 }, posts: { $addToSet: '$shortcode' } } },
        { $group: { _id: null, unique: { $sum: 1 }, recurrent: { $sum: { $cond: [{ $gte: [{ $size: '$posts' }, 2] }, 1, 0] } } } }],
      totals: [{ $group: { _id: null, comments: { $sum: 1 }, intent: { $sum: { $cond: ['$intent', 1, 0] } },
        ...Object.fromEntries(Object.keys(intentPatterns).map(key => [key, { $sum: { $cond: [`$${key}`, 1, 0] } }])),
        first: { $min: '$eventAt' }, last: { $max: '$eventAt' }, posts: { $addToSet: '$shortcode' } } },
        { $set: { posts: { $size: '$posts' } } }],
      questions: [{ $project: { _id: 1, shortcode: 1, eventAt: 1, text: 1, username: { $ifNull: ['$username', '$author.username'] }, question: { $or: ['$question', '$intent'] }, responders: { $setUnion: [[username.toLowerCase()],
          { $map: { input: '$post', as: 'item', in: { $toLower: { $ifNull: ['$$item.owner', ''] } } } }] } } }],
    } },
  ];
}
export async function profileAudience(database: Reader, username: string, range: AudienceRange) {
  const [result] = await database.collection('comments').aggregate<{
    heatmap: Array<{ day: number; hour: number; count: number }>;
    people: Array<{ unique: number; recurrent: number }>;
    totals: Array<{ comments: number; intent: number; pricing: number; booking: number; contact: number;
      first: Date; last: Date; posts: number }>;
    questions: Array<QuestionRoot & { text: string; username: string }>;
  }>(audiencePipeline(username, range)).toArray();
  const questions = await questionResponses(database, username, range, result?.questions ?? []);
  return { from: range.from.toISOString(), to: range.to.toISOString(), timezone: audienceTimezone,
    heatmap: result?.heatmap ?? [], people: result?.people[0] ?? { unique: 0, recurrent: 0 },
    totals: result?.totals[0] ?? { comments: 0, intent: 0, pricing: 0, booking: 0, contact: 0, first: null, last: null, posts: 0 },
    questions, comments: (result?.questions ?? []).map(comment => ({ id: String(comment._id),
      shortcode: comment.shortcode, username: comment.username, text: comment.text, question: comment.question,
      createdAt: new Date(comment.eventAt).toISOString() })) };
}
