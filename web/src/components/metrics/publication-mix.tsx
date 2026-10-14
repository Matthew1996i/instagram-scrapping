'use client';

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { number } from '@/shared/format';

export function PublicationMix({ types, total }: { types: Array<{ _id: string; count: number }>; total: number }) {
  const data = types.map(type => ({ name: type._id === 'reel' ? 'Reels' : type._id === 'post' ? 'Posts' : 'Outros',
    value: type.count, color: type._id === 'reel' ? '#87c83f' : '#deded9' }));
  return <div className="card publication-mix"><h2>Formato das publicações</h2>
    <p className="section-description">Distribuição da base coletada</p>
    {total ? <><div className="mix-chart" role="img" aria-label={data.map(row => `${row.name}: ${number(row.value)}`).join(', ')}>
      <ResponsiveContainer width="100%" height="100%"><PieChart>
        <Pie data={data} dataKey="value" nameKey="name" innerRadius={46} outerRadius={64} paddingAngle={3} stroke="none" isAnimationActive={false}>
          {data.map(row => <Cell key={row.name} fill={row.color} />)}</Pie>
        <Tooltip wrapperStyle={{ zIndex: 10 }} allowEscapeViewBox={{ x: true, y: true }} formatter={value => number(Number(value))} contentStyle={{ border: '1px solid #ececea', borderRadius: 8, fontSize: 11 }} />
      </PieChart></ResponsiveContainer><div className="mix-total"><strong>{number(total)}</strong><small>coletadas</small></div>
    </div><div className="mix-legend">{data.map(row => <div key={row.name}><i style={{ background: row.color }} /><span>{row.name}</span><strong>{number(row.value)}</strong></div>)}</div></>
      : <p className="empty">Aguardando publicações coletadas.</p>}
  </div>;
}
