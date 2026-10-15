'use client';
import { useMemo, useState } from 'react';
import type { Dayjs } from 'dayjs';
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PeriodAnalysis } from '@/services/profiles/profiles.types';
import { commentPoints } from './comment-points';
import { number } from '@/shared/format';
import { CommentChangeIndicator } from './comment-change-indicator';

export const CommentsChart = ({ comments, range, analysis, previousTotal }: { comments: Array<{ id: string; createdAt: string }>; range: [Dayjs, Dayjs]; analysis?: PeriodAnalysis; previousTotal?: number }) => {
  const [hidden, setHidden] = useState<string[]>([]);
  const toggle = (key: string) => setHidden(previous => previous.includes(key) ? previous.filter(item => item !== key) : [...previous, key]);
  const classifications = analysis?.status === 'completed' ? analysis.comments : undefined;
  const points = useMemo(() => commentPoints(comments, range[0], range[1], classifications), [comments, range, classifications]);
  const total = points.reduce((sum, point) => sum + point.comments, 0);
  return <section className="card chartCard comments-trend-chart" aria-label="Comentários do público por dia">
    <div className="chart-heading"><div className="followersChartSeries">Comentários do público</div><div className="comment-chart-total"><strong>{number(total)}</strong><CommentChangeIndicator current={total} previous={previousTotal} /></div>
      <small>Comentários por dia no período</small></div>
    <div className="chartArea"><ResponsiveContainer width="100%" height="100%"><AreaChart data={points} margin={{ top: 12, right: 12, left: 0, bottom: 4 }}>
      <CartesianGrid stroke="#ececea" strokeDasharray="3 5" vertical={false} />
      <XAxis dataKey="time" type="number" domain={[range[0].valueOf(), range[1].valueOf()]}
        tickFormatter={value => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }).format(new Date(value))}
        tick={{ fontSize: 10 }} stroke="#72736e" tickLine={false} axisLine={false} minTickGap={24} />
      <YAxis allowDecimals={false} width={40} tick={{ fontSize: 10 }} stroke="#72736e" tickLine={false} axisLine={false} />
      <Tooltip formatter={(value, name) => [number(Number(value)), name]} labelFormatter={value => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(new Date(Number(value)))}
        contentStyle={{ background: '#fff', border: '1px solid #ececea', borderRadius: 8, fontSize: 11 }} />
      <Legend content={() => <div style={{ display: 'flex', justifyContent: 'center', gap: 12, paddingTop: 12 }}>
        {[['negative', 'Negativos', '#ef5749'], ['positive', 'Positivos', '#87c83f'], ['comments', 'Total', '#697b88']].map(([key, label, color]) => <button key={key} type="button" aria-pressed={!hidden.includes(key)} onClick={() => toggle(key)} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: 0, background: 'none', padding: '4px 0', fontSize: 11, cursor: 'pointer', color, opacity: hidden.includes(key) ? .35 : 1 }}><span style={{ width: 14, borderTop: `2px ${key === 'negative' ? 'dotted' : 'solid'} ${color}` }}/>{label}</button>)}
      </div>} />
      <Area name="Total" dataKey="comments" hide={hidden.includes('comments')} type="monotone" stroke="#697b88" fill="#697b88" fillOpacity={0.12} strokeWidth={1.5} dot={false} activeDot={false} isAnimationActive={false} />
      <Area name="Positivos" dataKey="positive" hide={hidden.includes('positive')} type="monotone" stroke="#87c83f" fill="#87c83f" fillOpacity={0.16} strokeWidth={1.5} dot={false} activeDot={false} isAnimationActive={false} />
      <Area name="Negativos" dataKey="negative" hide={hidden.includes('negative')} type="monotone" stroke="#ef5749" fill="#ef5749" fillOpacity={0.16} strokeDasharray="4 3" strokeWidth={1.5} dot={false} activeDot={false} isAnimationActive={false} />
    </AreaChart></ResponsiveContainer></div>
  </section>;
};
