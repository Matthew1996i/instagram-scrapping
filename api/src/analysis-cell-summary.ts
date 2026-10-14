import type { AudienceCell } from './audience-cell';
import type { PeriodAnalysis } from './jev-period-analysis';

const time = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export function analysisCellSummary(period: PeriodAnalysis | undefined, cell: AudienceCell): PeriodAnalysis | undefined {
  if (period?.status !== 'completed' || !period.comments) return;
  const comments = period.comments.filter(comment => {
    const at = new Date(comment.createdAt);
    if (!Number.isFinite(at.valueOf())) return false;
    const parts = time.formatToParts(at);
    return weekdays.indexOf(parts.find(part => part.type === 'weekday')!.value) + 1 === cell.day &&
      Number(parts.find(part => part.type === 'hour')!.value) === cell.hour;
  });
  const result: PeriodAnalysis = { status: 'completed', from: period.from, to: period.to,
    total: comments.length, processed: comments.length, model: period.model, comments,
    signals: { pricing: 0, booking: 0, contact: 0, intent: 0, uncertain: 0 },
    sentiment: { positive: 0, neutral: 0, negative: 0, unclear: 0 } };
  for (const comment of comments) {
    let intent = false, uncertain = false;
    for (const category of ['pricing', 'booking', 'contact'] as const) {
      if (comment[category] === 'yes') { result.signals[category]++; intent = true; }
      if (comment[category] === 'unclear') uncertain = true;
    }
    if (intent) result.signals.intent++;
    if (uncertain) result.signals.uncertain++;
    result.sentiment[comment.sentiment]++;
  }
  return result;
}
