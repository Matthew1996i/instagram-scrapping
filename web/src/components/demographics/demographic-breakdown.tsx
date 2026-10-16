'use client';
import type { ReactNode } from 'react';
import { MetricLoadingShape } from '@/components/charts/metric-loading-shape';
import { ExpandableCard } from '@/components/charts/expandable-card';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { DemographicSegment } from '@/services/connections/demographics.types';
import { DemographicInfo } from './demographic-info';
import { number } from '@/shared/format';
export function DemographicBreakdown({ title, rows, loading = false, variant = 'bars', colors = {} }: { title: string; rows: DemographicSegment[]; loading?: boolean; variant?: 'bars' | 'pie'; colors?: Record<string, string> }) {
  return <ExpandableCard expandable={false} title={title} className="demographic-breakdown"><h3>{title}</h3>{loading ? <div className="demographic-bars"><MetricLoadingShape variant={variant === 'pie' ? 'pie' : 'horizontal'} /></div> : rows.length ? <div className="demographic-bars">
    {variant === 'pie' ? <ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={rows} dataKey="value" nameKey="label" cx="50%" cy="45%" outerRadius="80%" isAnimationActive={false}>
      {rows.map((row, index) => <Cell key={row.label} fill={colors[row.label] || ['var(--accent)', 'var(--positive)', 'var(--text-secondary)'][index % 3]} />)}
    </Pie><Tooltip formatter={(value, name) => [number(Number(value)), name]} /><Legend iconType="circle" wrapperStyle={{ fontSize: 10 }} formatter={label => <span style={{ color: 'var(--text-primary)' }}>{label}</span>} /></PieChart></ResponsiveContainer> : <ResponsiveContainer width="100%" height="100%"><BarChart data={rows} layout="vertical" margin={{ top: 8, right: 18, bottom: 0, left: 0 }}>
      <CartesianGrid stroke="var(--border)" horizontal={false} strokeDasharray="3 5" /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} />
      <YAxis type="category" dataKey="label" width={85} tick={{ fontSize: 11 }} tickLine={false} />
      <Tooltip formatter={value => [number(Number(value)), 'Contas']} /><Bar dataKey="value" fill="var(--accent)" radius={[0, 3, 3, 0]} isAnimationActive={false} />
    </BarChart></ResponsiveContainer>}
  </div> : <p className="empty">Não disponibilizado pela Meta.</p>}</ExpandableCard>;
}
function DemographicRankingContent({ title, rows, action, loading, onSelect }: { onSelect?: (label: string) => void; title: string; rows: DemographicSegment[]; action?: ReactNode; loading?: boolean }) {
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  return <><div className="demographic-ranking-heading"><h3>{title}</h3>{action}</div>{loading ? <div className="demographic-ranking"><MetricLoadingShape variant="table" /></div> : rows.length ? <div className="demographic-ranking"><table>
    <thead><tr><th>Local</th><th>Contas</th><th>% <DemographicInfo label="Sobre os percentuais">Participação entre as contas informadas nesta lista; não representa todo o público da conta.</DemographicInfo></th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.label}><td>{onSelect ? <button type="button" className="demographic-location-link" onClick={() => onSelect(row.label)}>{row.label}</button> : row.label}</td><td>{number(row.value)}</td><td>{total ? `${(row.value / total * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—'}</td></tr>)}</tbody>
  </table></div> : <p className="empty">Não disponibilizado pela Meta.</p>}</>;
}

export function DemographicRanking(props: { onSelect?: (label: string) => void; title: string; rows: DemographicSegment[]; action?: ReactNode; loading?: boolean }) {
  return <ExpandableCard expandable={false} title={props.title} className="demographic-breakdown"><DemographicRankingContent {...props} /></ExpandableCard>;
}
