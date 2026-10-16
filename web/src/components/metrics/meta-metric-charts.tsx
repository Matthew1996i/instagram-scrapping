'use client';
import { MetricLoadingShape } from '@/components/charts/metric-loading-shape';
import { ExpandableCard } from '@/components/charts/expandable-card';
import { MetaFollowerGrowthChart } from './meta-follower-growth-chart';
import dayjs from '@/shared/dayjs';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AccountInsights } from '@/services/connections/connections.types';
import { number } from '@/shared/format';

export function MetaTrendCharts({ reachInsights, growthInsights, loadingReach, loadingGrowth, reachError, growthError, followers, periodEnd }: { reachInsights?: AccountInsights; growthInsights?: AccountInsights; loadingReach: boolean; loadingGrowth: boolean; reachError?: boolean; growthError?: boolean; followers: number | null; periodEnd: number }) {
  const reach = reachInsights?.reach || [];
  return <>
    <MetaFollowerGrowthChart insights={growthInsights} loading={loadingGrowth} error={growthError} followers={followers} periodEnd={periodEnd} />
    <ExpandableCard title="Alcance diário" className="chartCard"><div className="chart-heading"><h3>Alcance diário</h3><small>Contas únicas por dia</small></div>
      {loadingReach ? <div className="chartArea"><MetricLoadingShape variant="area" /></div> : reach.length ? <div className="chartArea"><ResponsiveContainer width="100%" height="100%"><AreaChart data={reach} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
        <XAxis dataKey="at" tickFormatter={value => dayjs(value).tz('America/Sao_Paulo').format('DD/MM')} tick={{ fontSize: 10 }} tickLine={false} />
        <YAxis allowDecimals={false} width={50} tick={{ fontSize: 10 }} tickLine={false} />
        <Tooltip labelFormatter={value => dayjs(String(value)).tz('America/Sao_Paulo').format('DD/MM/YYYY')} formatter={value => [number(Number(value)), 'Alcance']} />
        <Area dataKey="value" stroke="var(--accent)" fill="var(--accent)" fillOpacity={0.1} strokeWidth={1.5} connectNulls={false} isAnimationActive={false} />
      </AreaChart></ResponsiveContainer></div> : <p className="empty">{reachError ? 'Falha ao consultar o alcance. Recarregue para tentar novamente.' : 'A Meta ainda não disponibilizou alcance diário para este período.'}</p>}
    </ExpandableCard>
  </>;
}
export function MetaInteractionsChart({ insights, loading = false, error = false }: { insights?: AccountInsights; loading?: boolean; error?: boolean }) {
  const points = ([['likes', 'Curtidas'], ['comments', 'Comentários'], ['saves', 'Salvamentos'], ['shares', 'Compartilhamentos']] as const)
    .flatMap(([key, name]) => insights?.totals[key] != null ? [{ name, value: insights.totals[key] }] : []);
  return <ExpandableCard title="Interações no período" className="chartCard"><div className="chart-heading"><h3>Interações no período</h3></div>
    {loading ? <div className="chartArea"><MetricLoadingShape variant="bars" /></div> : points.length ? <div className="chartArea"><ResponsiveContainer width="100%" height="100%"><BarChart data={points} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
      <CartesianGrid stroke="var(--border)" vertical={false} strokeDasharray="3 5" /><XAxis dataKey="name" tick={{ fontSize: 10 }} tickLine={false} />
      <YAxis width={50} tick={{ fontSize: 10 }} allowDecimals={false} tickLine={false} /><Tooltip formatter={value => number(Number(value))} />
      <Bar dataKey="value" name="Interações" fill="var(--accent)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
    </BarChart></ResponsiveContainer></div> : <p className="empty">{error ? 'Falha ao consultar as interações. Recarregue para tentar novamente.' : 'Sem métricas de interação disponibilizadas pela Meta neste período.'}</p>}
  </ExpandableCard>;
}
