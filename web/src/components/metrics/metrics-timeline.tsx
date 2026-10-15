'use client';

import { useMemo } from 'react';
import { ConfigProvider, theme } from 'antd';
import ptBR from 'antd/locale/pt_BR';
import dayjs, { type Dayjs } from 'dayjs';
import 'dayjs/locale/pt-br';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Metric } from '@/services/profiles/profiles.types';
import { date, number } from '@/shared/format';
import { AudienceFeedback } from '@/components/audience/comment-evidence';
import { AudienceInsights } from '@/components/audience/audience-insights';
import { timelinePoints } from './timeline-points';
import { CommentWordCloud } from './comment-word-cloud';
import { PublicationPerformanceList } from './publication-performance';
import { useAudienceData } from '@/components/audience/use-audience-data';
import { CommentsChart } from './comments-chart';
import { DashboardSkeleton } from './dashboard-skeleton';
import { AnalysisPeriodPicker } from '@/components/filters/analysis-period-picker';
import { useAnalysisFilters } from '@/components/filters/use-analysis-filters';
import { PageHeaderFilters } from '@/components/layout/page-header-filters';
import { followerChanges } from '@/services/profiles/follower-changes';
import { FollowerChangeIndicators } from './follower-change-indicators';
import { previousAnalysisRange } from '@/shared/analysis-range';
import './dashboard-density.css';

type TimelinePoint = ReturnType<typeof timelinePoints>[number];

export const MetricsTimeline = ({ history, username, refreshKey, source = 'local' }: { history: Metric[]; username: string; refreshKey: number; source?: string }) => {
  const { range, setRange } = useAnalysisFilters(30);
  const { data, error } = useAudienceData(username, range[0].toISOString(), range[1].toISOString(), source);
  const previousRange = previousAnalysisRange(range[0], range[1]);
  const { data: previousData } = useAudienceData(username, previousRange[0].toISOString(), previousRange[1].toISOString(), source);
  const points = useMemo(() => timelinePoints(history, range[0], range[1]),
    [history, range]);
  const controls = <div className="card brand-filters profile-filters"><div className="periodControls"><span id="analysis-period-label" className="filter-period-label">Período de análise</span>
    <AnalysisPeriodPicker value={range} onChange={setRange} labelledBy="analysis-period-label" /></div></div>;
  return <ConfigProvider locale={ptBR} theme={{ algorithm: theme.defaultAlgorithm,
    token: { colorBgContainer: '#ffffff', colorBorder: '#ececea', borderRadius: 8 } }}>
    <div className="dashboard-density profile-metrics"><PageHeaderFilters>{controls}</PageHeaderFilters>
    {error ? <div className="card" role="alert">{error}</div> : !data ? <DashboardSkeleton /> : <>
      <AudienceInsights username={username} data={data} refreshKey={refreshKey}>
        <div className="audience-dashboard profile-trend-charts"><FollowersChart points={points} range={range} history={history} /><CommentsChart previousTotal={previousData?.comments?.length} comments={data.comments ?? []} analysis={data.analysis} range={range} /></div>
      </AudienceInsights>
      <div className="dashboard-context-grid"><AudienceFeedback data={data} /><CommentWordCloud comments={data.comments ?? []} height={220} /></div>
      <PublicationPerformanceList username={username} from={range[0].toISOString()} to={range[1].toISOString()} />
    </>}</div>
  </ConfigProvider>;
};

const FollowersChart = ({ points, range, history }: { points: TimelinePoint[]; range: [Dayjs, Dayjs]; history: Metric[] }) => {
  const measured = points.filter((point): point is TimelinePoint & { followers: number } =>
    point.followers !== null);
  const values = measured.map(point => point.followers);
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const padding = Math.max(1, Math.ceil((maximum - minimum) * .15));
  const domain: [number, number] = [Math.max(0, minimum - padding), maximum + padding];
  const first = values[0];
  const latest = values.at(-1);
  const changes = followerChanges(history, range[0].valueOf(), range[1].valueOf());
  const previous = previousAnalysisRange(range[0], range[1]);
  const previousChanges = followerChanges(history, previous[0].valueOf(), previous[1].valueOf());
  const days = range[1].startOf('day').diff(range[0].startOf('day'), 'day');
  const ticks = Array.from({ length: days + 1 }, (_, index) => index)
    .map(index => range[0].startOf('day').add(index, 'day').hour(12).valueOf())
    .filter(time => time >= range[0].valueOf() && time <= range[1].valueOf());


  return <section className="card chartCard followersChart" aria-label="Monitoramento de seguidores">
    <div className="chart-heading"><div className="followersChartSeries">Monitoramento de seguidores</div><FollowerChangeIndicators changes={changes} previous={previousChanges} /></div>
    {measured.length > 0 ? <><div className="chartArea" role="img"
      aria-label={`Seguidores: ${number(first)} no início das coletas e ${number(latest)} na última coleta do período.`}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#ececea" strokeOpacity={0.75} vertical={true} strokeDasharray="3 5" />
          <XAxis padding={{ left: 8, right: 8 }} dataKey="time" type="number" domain={[range[0].valueOf(), range[1].valueOf()]} ticks={days > 1 ? ticks : undefined} minTickGap={20}
            tickFormatter={value => dayjs(Number(value)).tz('America/Sao_Paulo').format(days > 1 ? 'DD/MM' : 'HH:mm')}
            stroke="#72736e" tickLine={false} axisLine={false} tick={{ fontSize: 10 }} />
          <YAxis domain={domain} allowDecimals={false} tickFormatter={value => number(value)}
            tickCount={3} width={60} stroke="#72736e" tickLine={false} axisLine={false}
            tick={{ fontSize: 10 }} />
          <Tooltip labelFormatter={value => {
            const point = points.find(item => item.time === Number(value));
            return point?.capturedAt ? date(point.capturedAt) : dayjs(Number(value)).tz('America/Sao_Paulo').format('DD/MM/YYYY');
          }} formatter={value => [number(Number(value)), 'Seguidores']}
            cursor={{ stroke: 'var(--accent)', strokeOpacity: .35, strokeDasharray: '4 4' }}
            contentStyle={{ background: '#ffffff', border: '1px solid #ececea', borderRadius: 8 }} />
          <Area fill="var(--accent)" fillOpacity={0.10} type="monotone" dataKey="followers" stroke="var(--accent)" strokeWidth={1.5} connectNulls={false}
            dot={false}
            activeDot={false}
            isAnimationActive={true} animationDuration={300} animationEasing="ease-out" />
        </AreaChart>
      </ResponsiveContainer>
    </div></>
      : <p className="empty">Nenhuma coleta de seguidores neste período.</p>}
  </section>;
};
