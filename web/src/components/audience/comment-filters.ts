import type { PeriodAnalysis } from '../../services/profiles/profiles.types';
export type CommentFilter = { sentiment?: keyof PeriodAnalysis['sentiment']; intent?: 'pricing' | 'booking' | 'contact' };
export const filterComments = <T extends { id: string }>(items: T[], classified: PeriodAnalysis['comments'], filter: CommentFilter): T[] => {
  if (!filter.sentiment && !filter.intent) return items;
  const byId = new Map(classified?.map(item => [item.id, item]));
  return items.filter(item => {
    const evidence = byId.get(item.id);
    return !!evidence && (!filter.sentiment || evidence.sentiment === filter.sentiment) && (!filter.intent || evidence[filter.intent] === 'yes');
  });
};
