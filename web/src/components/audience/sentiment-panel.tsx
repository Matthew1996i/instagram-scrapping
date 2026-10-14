'use client';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { PeriodAnalysis } from '@/services/profiles/profiles.types';
import type { CommentFilter } from './comment-filters';
import { number } from '@/shared/format';
const sentiments = [
  { key: 'positive', label: 'Positivo', color: '#87c83f' }, { key: 'neutral', label: 'Neutro', color: '#b4b6ae' },
  { key: 'negative', label: 'Negativo', color: '#df5c4d' }, { key: 'unclear', label: 'Indefinido', color: '#edbc64' },
] as const;
type IntentSignals = Pick<PeriodAnalysis['signals'], 'pricing' | 'booking' | 'contact'>;
type FilterProps = { filter?: CommentFilter; onFilter?: (filter: CommentFilter) => void };
export function SentimentBreakdown({ sentiment, total, signals, filter = {}, onFilter }: { sentiment: PeriodAnalysis['sentiment']; total: number; signals?: IntentSignals } & FilterProps) {
  const values = sentiments.map(item => ({ ...item, value: sentiment[item.key] }));
  const intents = [{ key: 'pricing', label: 'Preço e orçamento' }, { key: 'booking', label: 'Agendamento' }, { key: 'contact', label: 'Contato e localização' }] as const;
  const maximum = Math.max(1, ...intents.map(item => signals?.[item.key] ?? 0));
  return <><div className="sentiment-overview"><div className="sentiment-chart"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={values} dataKey="value" nameKey="label" innerRadius="70%" outerRadius="90%" paddingAngle={2} isAnimationActive={false}>
    {values.map(item => <Cell key={item.key} fill={item.color} cursor={onFilter ? 'pointer' : undefined} onClick={() => onFilter?.({ ...filter, sentiment: filter.sentiment === item.key ? undefined : item.key })} />)}</Pie><Tooltip wrapperStyle={{ zIndex: 10 }} content={({ active, payload }) => active && payload?.length ?
      <div className="sentiment-tooltip"><span>{payload[0].name}</span><strong>{number(Number(payload[0].value))} comentários</strong></div> : null} /></PieChart></ResponsiveContainer>
    <div className="sentiment-center"><strong>{number(total)}</strong><span>comentários</span></div></div>
    <div className="sentiment-key">{values.map(item => <button type="button" key={item.key} disabled={!onFilter} aria-pressed={filter.sentiment === item.key} onClick={() => onFilter?.({ ...filter, sentiment: filter.sentiment === item.key ? undefined : item.key })}><i style={{ background: item.color }} />{item.label}<strong>{number(item.value)}</strong></button>)}</div></div>
    {signals && <div className="sentiment-intent"><h4>Sinais de intenção</h4><p>Pedidos identificados nestes comentários</p>
      {intents.map(item => <button type="button" className="sentiment-intent-row" key={item.key} disabled={!onFilter} aria-pressed={filter.intent === item.key} onClick={() => onFilter?.({ ...filter, intent: filter.intent === item.key ? undefined : item.key })}><div><span>{item.label}</span><strong>{number(signals[item.key])}</strong></div>
        <div className="coverage-track"><span style={{ width: `${signals[item.key] / maximum * 100}%` }} /></div></button>)}
    </div>}</>;
}
export function SentimentPanel({ analysis, filter, onFilter }: { analysis?: Pick<PeriodAnalysis, 'status' | 'sentiment' | 'total'> & { signals?: IntentSignals } } & FilterProps) {
  return <section className="sentiment-panel" aria-label="Sentimento dos comentários selecionados"><h3>Sentimento do público</h3>
    {analysis?.status !== 'completed' ? <p className="empty">Análise indisponível no momento.</p> : !analysis.total ? <p className="empty">Sem comentários para analisar.</p> :
      <SentimentBreakdown sentiment={analysis.sentiment} total={analysis.total} signals={analysis.signals} filter={filter} onFilter={onFilter} />}
  </section>;
}
