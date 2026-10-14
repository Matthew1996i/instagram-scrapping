'use client';

import { MessagesSquare, Repeat2, Target, UsersRound } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ProfileAudience } from '@/services/profiles/profiles.types';
import { number } from '@/shared/format';
import { KpiCard } from '@/components/metrics/kpi-card';
import { AudienceHeatmap } from './audience-heatmap';
import { AudienceCharts } from './audience-charts';
export const AudienceInsights = ({ username, data, refreshKey, children }: {
  username: string; data: ProfileAudience; refreshKey: number; children?: ReactNode;
}) => {
  const key = `${data.cacheScope}:${username}:${data.from}:${data.to}`;
  const analysis = data.analysis ?? null;
  const recurrent = data.people.unique ? data.people.recurrent / data.people.unique * 100 : null;
  return <div className="audience-business-dashboard">
    <div className="dashboard-overview"><div className="dashboard-summary-column"><div className="publication-kpis">
      <KpiCard label="Público participante" icon={<UsersRound size={16} />} value={number(data.people.unique)}
        context={`${number(data.totals.comments)} comentários · ${number(data.totals.posts)} publicações`} />
      <KpiCard label="Público recorrente" icon={<Repeat2 size={16} />} value={recurrent === null ? '—' : `${recurrent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}
        context={`${number(data.people.recurrent)} ${data.people.recurrent === 1 ? 'pessoa em' : 'pessoas em'} 2+ publicações`} />
      <KpiCard label="Sinais de compra ou contato" icon={<Target size={16} />} value={analysis?.status === 'completed' ? number(analysis.signals.intent) : '—'}
        context={analysis?.status === 'completed' ? 'Pedidos identificados nos comentários' : 'Análise indisponível'} />
      <KpiCard label="Dúvidas sem resposta registrada" icon={<MessagesSquare size={16} />} value={number(data.questions.total - data.questions.answered)}
        context={`De ${number(data.questions.total)} perguntas no período`} />
    </div></div>{children}</div>
    <div className="audience-analysis-grid"><AudienceHeatmap key={key} data={data} username={username} refreshKey={refreshKey} />
      <AudienceCharts data={data} analysis={analysis} /></div>
  </div>;
};
