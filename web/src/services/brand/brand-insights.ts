import type { AttentionKind, BrandAudience } from './brand.types';
export function brandEvidence(data: BrandAudience, kind: AttentionKind) {
  const service = new Map(data.questions.evidence?.map(item => [`${item.shortcode}:${item.id}`, item]));
  const analysis = new Map(data.analysis?.comments?.map(item => [item.id, item]));
  return data.comments.filter(comment => {
    const response = service.get(`${comment.shortcode}:${comment.id}`), classification = analysis.get(comment.id);
    if (kind === 'negative') return data.analysis?.status === 'completed' && classification?.sentiment === 'negative';
    if (!response) return false;
    if (kind === 'unanswered') return response.question && response.replies === 0;
    return data.analysis?.status === 'completed' && classification?.booking === 'yes' && response.replies === 0;
  });
}
export function brandIndicators(data: BrandAudience) {
  const complete = data.analysis?.status === 'completed';
  return { people: data.people.unique, intent: complete ? data.analysis!.signals.intent : null,
    negative: complete ? data.analysis!.sentiment.negative : null,
    unanswered: data.questions.total - data.questions.answered };
}
export function changeLabel(current: number | null, previous: number | null | undefined) {
  if (current === null || previous === null || previous === undefined) return 'Sem comparação disponível';
  if (previous === 0) return current === 0 ? 'Sem mudança · anterior: 0' : `Anterior: 0 · +${current.toLocaleString('pt-BR')}`;
  const percent = (current - previous) / previous * 100;
  return `${percent > 0 ? '+' : ''}${percent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% · anterior: ${previous.toLocaleString('pt-BR')}`;
}
export function comparisonTone(current: number | null, previous: number | null | undefined, lowerIsBetter: boolean) {
  if (current == null || previous == null || current === previous) return 'neutral';
  return (current < previous) === lowerIsBetter ? 'positive' : 'negative';
}
