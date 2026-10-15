import { TrendingUp, TrendingDown } from 'lucide-react';
import { InfoTooltip } from '@/components/feedback/info-tooltip';
import { number } from '@/shared/format';
import { compareFollowerChange, type followerChanges } from '@/services/profiles/follower-changes';
import './follower-change-indicators.css';

const percentage = (value: number | null) => value === null ? 'N/D%' : `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
export const FollowerChangeIndicators = ({ changes, previous }: { changes: ReturnType<typeof followerChanges>; previous: ReturnType<typeof followerChanges> }) =>
  <div className="follower-change-indicators">{(['gained', 'lost'] as const).map(key => {
    const loss = key === 'lost', comparison = compareFollowerChange(changes?.[key], previous?.[key], loss);
    const Icon = comparison.tone === 'gain' ? TrendingUp : comparison.tone === 'loss' ? TrendingDown : loss ? TrendingDown : TrendingUp;
    const label = loss ? 'Perda' : 'Crescimento';
    const description = `${label}: soma das ${loss ? 'quedas' : 'altas'} entre as coletas do período. ${previous ? `Período anterior: ${number(previous[key])}.` : 'Sem coletas suficientes no período anterior.'} Verde indica melhora; vermelho, piora. ${loss ? 'Perder menos seguidores é uma melhora.' : 'Ganhar mais seguidores é uma melhora.'} A porcentagem compara com o período anterior de mesma duração; quando a base é zero ou não há dados suficientes, N/D% indica que não é possível calcular a comparação. Não representa entradas ou saídas individuais.`;
    return <div key={key} className={`follower-change-${loss ? 'loss' : 'gain'}`} aria-label={label}>
      <b>{changes ? `${loss ? '−' : '+'}${number(changes[key])}` : '—'}</b>
      <small className={`follower-comparison-${comparison.percent === null ? 'neutral' : comparison.tone}`}><Icon size={14} aria-hidden="true" />{percentage(comparison.percent)}</small>
      <InfoTooltip description={description} label={`Sobre ${label.toLowerCase()} de seguidores`} />
    </div>;
  })}</div>;
