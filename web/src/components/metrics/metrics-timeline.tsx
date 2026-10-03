'use client';

import { useMemo, useState } from 'react';
import { ConfigProvider, DatePicker, theme } from 'antd';
import ptBR from 'antd/locale/pt_BR';
import dayjs, { type Dayjs } from 'dayjs';
import 'dayjs/locale/pt-br';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Metric } from '@/services/profiles/profiles.types';
import { date, number } from '@/shared/format';
import { timelinePoints } from './timeline-points';

const defaultRange = (): [Dayjs, Dayjs] => [dayjs().startOf('day').subtract(1, 'day'), dayjs().startOf('day')];
const presetDays = [1, 7, 30, 45];
type TimelinePoint = ReturnType<typeof timelinePoints>[number];

export function MetricsTimeline({ history }: { history: Metric[] }) {
  const [range, setRange] = useState<[Dayjs, Dayjs]>(defaultRange);
  const points = useMemo(() => timelinePoints(history, range[0].startOf('day'), range[1].startOf('day')),
    [history, range]);
  const onRange = (value: [Dayjs | null, Dayjs | null] | null) => {
    setRange(value?.[0] && value?.[1] ? [value[0], value[1]] : defaultRange());
  };
  const presets = presetDays.map(days => ({
    label: <span className="calendarPreset">{days} {days === 1 ? 'dia' : 'dias'}</span>,
    value: [dayjs().startOf('day').subtract(days, 'day'), dayjs().startOf('day')] as [Dayjs, Dayjs],
  }));
  return <ConfigProvider locale={ptBR} theme={{ algorithm: theme.darkAlgorithm,
    token: { colorPrimary: '#a892ff', colorBgContainer: '#1b1e2b', colorBorder: '#44485a', borderRadius: 5 } }}>
    <div className="periodControls">
      <DatePicker.RangePicker value={range} onChange={onRange} presets={presets} format="DD/MM/YYYY" allowClear
        getPopupContainer={trigger => trigger.closest('.profileShell') as HTMLElement || document.body}
        placeholder={['Data inicial', 'Data final']} /></div>
    <FollowersChart points={points} range={range} />
  </ConfigProvider>;
}

function FollowersChart({ points, range }: { points: TimelinePoint[]; range: [Dayjs, Dayjs] }) {
  const measured = points.filter((point): point is TimelinePoint & { followers: number } =>
    point.followers !== null);
  const values = measured.map(point => point.followers);
  const first = values[0];
  const latest = values.at(-1);
  const days = range[1].startOf('day').diff(range[0].startOf('day'), 'day');
  const step = days <= 7 ? 1 : days <= 30 ? 5 : 15;
  const ticks = Array.from({ length: days + 1 }, (_, index) => index)
    .filter(index => index % step === 0 || index === days)
    .map(index => range[0].startOf('day').add(index, 'day').hour(12).valueOf());
  const minimum = values.length ? Math.min(...values) : 0;
  const maximum = values.length ? Math.max(...values) : 0;
  const padding = Math.max(1, Math.ceil((maximum - minimum) * .15));
  const domain: [number, number] = [Math.max(0, minimum - padding), maximum + padding];

  return <section className="card chartCard followersChart" aria-label="Evolução de seguidores">
    <div className="followersChartSeries"><span aria-hidden="true" />Seguidores</div>
    {measured.length > 0 ? <><div className="chartArea" role="img"
      aria-label={`Seguidores: ${number(first)} no início das coletas e ${number(latest)} na última coleta do período.`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#34394a" strokeOpacity={0.75} vertical={false} strokeDasharray="3 5" />
          <XAxis dataKey="time" type="number" domain={[range[0].startOf('day').valueOf(),
            range[1].endOf('day').valueOf()]} ticks={ticks} minTickGap={20}
            tickFormatter={value => dayjs(Number(value)).format(days > 31 ? 'DD/MM/YY' : 'DD/MM')}
            stroke="#a4aabb" tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
          <YAxis domain={domain} allowDecimals={false} tickFormatter={value => number(value)}
            tickCount={3} width={76} stroke="#a4aabb" tickLine={false} axisLine={false}
            tick={{ fontSize: 12 }} />
          <Tooltip labelFormatter={value => {
            const point = points.find(item => item.time === Number(value));
            return point?.capturedAt ? date(point.capturedAt) : dayjs(Number(value)).format('DD/MM/YYYY');
          }} formatter={value => [number(Number(value)), 'Seguidores']}
            cursor={{ stroke: '#a892ff', strokeOpacity: .35, strokeDasharray: '4 4' }}
            contentStyle={{ background: '#1b1e2b', border: '1px solid #44485a', borderRadius: 5 }} />
          <Line dataKey="followers" stroke="#a892ff" strokeWidth={1.5} connectNulls={false}
            dot={measured.length <= 30 ? { r: 2.5, fill: '#a892ff', strokeWidth: 0 } : false}
            activeDot={{ r: 5, fill: '#a892ff', stroke: '#1b1e2b', strokeWidth: 2 }}
            isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div></>
      : <p className="empty">Nenhuma coleta de seguidores neste período.</p>}
  </section>;
}
