'use client';
import { Skeleton } from 'antd';
import { ChartPie } from 'lucide-react';
import { DemographicInfo } from '@/components/demographics/demographic-info';
import type { AccountInsights } from '@/services/connections/connections.types';
import { number } from '@/shared/format';
import { performanceRatio } from '@/shared/account-performance';

export function MetaPerformanceOverview({ insights, loading, error }: { insights?: AccountInsights; loading: boolean; error: boolean }) {
  const totals = insights?.totals;
  const percent = (value: number | null) => value === null ? '—' : `${value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
  const frequency = performanceRatio(totals?.views, totals?.reach);
  const metrics = [
    { label: 'Alcance', value: number(totals?.reach), info: 'Contas únicas alcançadas no período.' },
    { label: 'Engajamento', value: number(totals?.accounts_engaged), info: 'Contas únicas que interagiram no período.' },
    { label: 'Taxa de engajamento', value: percent(performanceRatio(totals?.accounts_engaged, totals?.reach, 100)), info: 'Contas engajadas divididas pelas contas alcançadas, multiplicado por 100.' },
    { label: 'Frequência', value: frequency === null ? '—' : frequency.toLocaleString('pt-BR', { maximumFractionDigits: 2 }), info: 'Visualizações divididas pelas contas alcançadas. Média de visualizações por conta alcançada.' },
    { label: 'Visualizações', value: number(totals?.views), info: 'Visualizações informadas pelo Instagram no período.' },
    { label: 'Interações', value: number(totals?.total_interactions), info: 'Total de interações informado pelo Instagram no período.' },
    { label: 'Curtidas', value: number(totals?.likes), info: 'Curtidas informadas pelo Instagram no período.' },
    { label: 'Comentários', value: number(totals?.comments), info: 'Comentários informados pelo Instagram no período.' },
    { label: 'Compartilhamentos', value: number(totals?.shares), info: 'Compartilhamentos informados pelo Instagram no período.' },
    { label: 'Salvos', value: number(totals?.saves), info: 'Salvamentos informados pelo Instagram no período.' },
    { label: 'Cliques', value: number(totals?.profile_links_taps), info: 'Toques nos links do perfil informados pela Meta; não representa todos os cliques em publicações.' },
  ];
  return <section className="card meta-performance-overview"><div className="meta-overview-heading"><ChartPie size={16} aria-hidden="true" /><h3>Visão geral</h3><DemographicInfo label="Sobre a visão geral">{insights?.limitation === 'outside_retention' ? 'Este período está fora da janela de insights consultável na Meta. Os dados indisponíveis não são substituídos por zeros.' : insights?.limitation === 'unique_totals_unavailable' ? 'Consulta dividida em janelas. Alcance e público engajado não são somados para evitar contar a mesma pessoa várias vezes.' : error ? 'Falha ao consultar a Meta. Recarregue para tentar novamente.' : 'Dados do Instagram para o período selecionado. Taxa de engajamento e frequência são calculadas com esses dados. Traços indicam métricas indisponíveis.'}</DemographicInfo></div>
    <div className="meta-overview-grid">{metrics.map(metric => <div className="meta-overview-metric" key={metric.label}><span>{metric.label}<DemographicInfo label={`Sobre ${metric.label.toLocaleLowerCase('pt-BR')}`}>{metric.info}</DemographicInfo></span><strong>{loading ? <Skeleton.Input active size="small" style={{ width: 65, height: 22 }} /> : metric.value}</strong></div>)}</div>
  </section>;
}
