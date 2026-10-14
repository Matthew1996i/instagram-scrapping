import { ArrowDown, ArrowUp, Minus, MessageCircleWarning, MessagesSquare, Target, UsersRound } from 'lucide-react';
import { KpiCard } from '@/components/metrics/kpi-card';
import type { BrandPeriods } from '@/services/brand/brand.types';
import { brandIndicators, comparisonTone } from '@/services/brand/brand-insights';
import { number } from '@/shared/format';

const Comparison = ({ current, previous, lowerIsBetter }: { current: number | null; previous: number | null | undefined; lowerIsBetter: boolean }) => {
  if (current == null || previous == null) return <span>Comparação indisponível</span>;
  const difference = current - previous;
  const Icon = difference > 0 ? ArrowUp : difference < 0 ? ArrowDown : Minus;
  const change = previous ? `${Math.abs(difference / previous * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : difference ? `+${number(difference)}` : 'Sem mudança';
  return <div className="brand-kpi-comparison">
    <span className={`brand-change ${comparisonTone(current, previous, lowerIsBetter)}`} aria-label={`${difference < 0 ? 'Queda de' : difference > 0 ? 'Aumento de' : ''} ${change}`}><Icon size={12} aria-hidden="true" />{change}</span>
    <span>Anterior: <b>{number(previous)}</b></span>
  </div>;
};

export const BrandSummary = ({ data }: { data: BrandPeriods }) => {
  const current = brandIndicators(data.current), previous = data.previous ? brandIndicators(data.previous) : null;
  const cards = [
    { key: 'people', label: 'Pessoas que comentaram', unit: 'pessoas', icon: <UsersRound size={16} /> },
    { key: 'intent', label: 'Informação e agendamento', unit: 'comentários', icon: <Target size={16} /> },
    { key: 'negative', label: 'Comentários negativos', unit: 'comentários', icon: <MessageCircleWarning size={16} /> },
    { key: 'unanswered', label: 'Dúvidas sem resposta', unit: 'dúvidas', icon: <MessagesSquare size={16} /> },
  ] as const;
  return <div className="publication-kpis brand-summary">{cards.map(card => <KpiCard key={card.key} label={card.label} icon={card.icon}
    value={<>{number(current[card.key])}<small className="brand-kpi-unit">{card.unit}</small></>}
    context={<Comparison current={current[card.key]} previous={previous?.[card.key]} lowerIsBetter={card.key === 'negative' || card.key === 'unanswered'} />} />)}</div>;
};
