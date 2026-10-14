import type { Dayjs } from 'dayjs';
import { analysisDateFormat, previousAnalysisRange } from '@/shared/analysis-range';
import { Tooltip } from 'antd';
import type { Metric } from '@/services/profiles/profiles.types';
import { audienceKpis } from '@/services/profiles/profile-kpis';
import { number, date } from '@/shared/format';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';

const signed = (value: number | null) => value === null ? '—' : `${value > 0 ? '+' : ''}${number(value)}`;

export const GrowthComparison = ({ history, range }: { history: Metric[]; range: [Dayjs, Dayjs] }) => {
  const [start, end] = range;
  const [previousStart, previousEnd] = previousAnalysisRange(start, end);
  const current = audienceKpis(history, start.valueOf(), end.valueOf());
  const previous = audienceKpis(history, previousStart.valueOf(), previousEnd.valueOf());
  const difference = current.growth !== null && previous.growth !== null ? current.growth - previous.growth : null;
  const percent = difference !== null && previous.growth !== null && previous.growth > 0
    ? difference / previous.growth * 100 : null;
  const ChangeIcon = difference === null || difference === 0 ? Minus : difference > 0 ? ArrowUpRight : ArrowDownRight;
  return <div className="growth-comparison" aria-label="Comparação com o período anterior">
    <Tooltip title={`${previousStart.format(analysisDateFormat)}–${previousEnd.format(analysisDateFormat)}. ${previous.growth === null ? 'Sem coletas suficientes para comparar.' : `Coletas: ${date(previous.from)} → ${date(previous.to)}`}`}>
    <div className="growth-comparison-item" tabIndex={0}><span>Período anterior</span>
      <strong>{signed(previous.growth)}<small> seguidores</small></strong>
      <small>{previous.growth === null ? 'Sem coletas suficientes' : `${previousStart.format('DD/MM')}–${previousEnd.format('DD/MM')}`}</small></div></Tooltip>
    <Tooltip title={`Diferença entre os saldos de dois períodos de mesma duração. São necessárias duas coletas em cada período. Coletas atuais: ${date(current.from)} → ${date(current.to)}.`}>
    <div className="growth-comparison-item" tabIndex={0}><span>Comparação do saldo</span>
      <strong className={`growth-change ${difference === null || difference === 0 ? '' : difference > 0 ? 'growth-positive' : 'growth-negative'}`}>
        {difference !== null && <ChangeIcon size={18} aria-hidden="true" />}
        {percent !== null ? `${Math.abs(percent).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% ${percent === 0 ? 'igual' : percent > 0 ? 'maior' : 'menor'}` : difference === null ? '—' : difference === 0 ? 'Sem variação' : signed(difference)}</strong>
      <small>{difference === null ? 'Comparação indisponível' : difference === 0 ? 'Mesmo saldo do período anterior' : `${number(Math.abs(difference))} seguidores a ${difference > 0 ? 'mais' : 'menos'}`}</small>
      </div></Tooltip>
  </div>;
};
