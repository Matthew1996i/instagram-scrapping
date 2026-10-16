'use client';
import { MetricLoadingShape } from '@/components/charts/metric-loading-shape';
import { ExpandableCard } from '@/components/charts/expandable-card';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AccountInsights } from '@/services/connections/connections.types';
import { FollowerGrowthIndicators } from './follower-growth-indicators';
import dayjs from '@/shared/dayjs';
import { number } from '@/shared/format';
export function MetaFollowerGrowthChart({ insights, followers, periodEnd, loading = false, error = false }: { insights?: AccountInsights; loading?: boolean; error?: boolean; followers: number | null; periodEnd: number }) {
  const points = insights?.dailyGrowth || [];
  const available = points.some(point => point.follows !== null || point.unfollows !== null);
  return <ExpandableCard title="Crescimento de seguidores" className="chartCard followersChart">
    <div className="followers-growth-header"><h3>Crescimento de seguidores</h3><FollowerGrowthIndicators loading={loading} followers={followers} net={!loading && !error ? insights?.growth.net ?? null : null} periodEnd={periodEnd} /></div>
    {loading ? <div className="chartArea"><MetricLoadingShape variant="area" /></div> : available ? <div className="chartArea"><ResponsiveContainer width="100%" height="100%">
      <AreaChart data={points} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
        <XAxis dataKey="at" tickFormatter={value => dayjs(value).tz('America/Sao_Paulo').format('DD/MM')} tick={{ fontSize: 10 }} tickLine={false} />
        <YAxis allowDecimals={false} width={42} tick={{ fontSize: 10 }} tickLine={false} />
        <Tooltip labelFormatter={value => dayjs(String(value)).tz('America/Sao_Paulo').format('DD/MM/YYYY')} formatter={(value, name) => [number(value == null ? null : Number(value)), name]} />
        <Area type="linear" dataKey="follows" fill="var(--accent)" fillOpacity={0.1} name="Novos seguidores" stroke="var(--accent)" strokeWidth={1.5} dot={points.length === 1} connectNulls={false} isAnimationActive={false} />
        <Area type="linear" dataKey="unfollows" fill="var(--negative)" fillOpacity={0.08} name="Deixaram de seguir" stroke="var(--negative)" strokeDasharray="5 3" strokeWidth={1.5} dot={points.length === 1} connectNulls={false} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer></div> : <p className="empty">{error ? 'Falha ao consultar o crescimento. Recarregue para tentar novamente.' : 'A Meta ainda não disponibilizou o crescimento diário neste período.'}</p>}
  </ExpandableCard>;
}
