import type { AudienceCell, CellComments, ProfileAudience } from '@/services/profiles/profiles.types';

const time = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function loadedCellData(data: ProfileAudience | undefined, cell: AudienceCell, official = false): CellComments | null {
  if (!data?.comments || !official && (data.analysis?.status !== 'completed' || !data.analysis.comments)) return null;
  const items = data.comments.filter(comment => {
    const parts = time.formatToParts(new Date(comment.createdAt));
    return days.indexOf(parts.find(part => part.type === 'weekday')!.value) + 1 === cell.day &&
      Number(parts.find(part => part.type === 'hour')!.value) === cell.hour;
  }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const ids = new Set(items.map(comment => comment.id));
  const classified = (data.analysis?.comments || []).filter(comment => ids.has(comment.id));
  if (!official && classified.length !== items.length) return null;
  const sentiment = { positive: 0, neutral: 0, negative: 0, unclear: 0 };
  const signals = { pricing: 0, booking: 0, contact: 0, intent: 0, uncertain: 0 };
  for (const comment of classified) {
    sentiment[comment.sentiment]++;
    for (const category of ['pricing', 'booking', 'contact'] as const) if (comment[category] === 'yes') signals[category]++;
    if ([comment.pricing, comment.booking, comment.contact].includes('yes')) signals.intent++;
    if ([comment.pricing, comment.booking, comment.contact].includes('unclear')) signals.uncertain++;
  }
  return { total: items.length, items, analysis: { status: classified.length === items.length ? 'completed' : data.analysis?.status === 'completed' ? 'failed' : data.analysis?.status || 'failed', from: data.from, to: data.to,
    total: items.length, processed: items.length, model: data.analysis?.model, sentiment, signals, comments: classified } };
}
