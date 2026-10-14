import type { Dayjs } from 'dayjs';
const dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });

export const commentPoints = (comments: Array<{ id?: string; createdAt: string }>, start: Dayjs, end: Dayjs,
  classifications?: Array<{ id: string; sentiment: string }>) => {
  const sentiments = new Map(classifications?.map(comment => [comment.id, comment.sentiment]));
  const counts = new Map<string, { comments: number; positive: number; negative: number; classified: number }>();
  for (const comment of comments) {
    const timestamp = Date.parse(comment.createdAt);
    if (!Number.isFinite(timestamp) || timestamp < start.valueOf() || timestamp > end.valueOf()) continue;
    const parts = dateFormat.formatToParts(new Date(timestamp));
    const key = ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)!.value).join('-');
    const count = counts.get(key) ?? { comments: 0, positive: 0, negative: 0, classified: 0 };
    count.comments++;
    const sentiment = comment.id ? sentiments.get(comment.id) : undefined;
    if (sentiment) count.classified++;
    if (sentiment === 'positive') count.positive++;
    if (sentiment === 'negative') count.negative++;
    counts.set(key, count);
  }
  const days = end.startOf('day').diff(start.startOf('day'), 'day') + 1;
  return Array.from({ length: days }, (_, index) => {
    const day = start.startOf('day').add(index, 'day');
    const count = counts.get(day.format('YYYY-MM-DD')) ?? { comments: 0, positive: 0, negative: 0, classified: 0 };
    const complete = classifications !== undefined && count.classified === count.comments;
    return { time: Math.max(start.valueOf(), Math.min(end.valueOf(), day.hour(12).valueOf())), comments: count.comments,
      positive: complete ? count.positive : null, negative: complete ? count.negative : null };
  });
};
