'use client';
import { Skeleton } from 'antd';
import { ChartSkeleton } from '@/components/metrics/chart-skeleton';
import '@/components/metrics/dashboard-density.css';
const line = (width: number, height = 12) => <Skeleton.Input active size="small" style={{ width, height, minWidth: 0, maxWidth: '100%' }} />;
export const BrandSkeleton = () => {
  return <div className="brand-content dashboard-density" role="status" aria-label="Carregando visão da marca">
    <div className="dashboard-overview"><div className="dashboard-summary-column"><div className="publication-kpis">{[0, 1, 2, 3].map(index => <section className="card kpi-card" key={index}>{line(140)}<div className="skeleton-value">{line(70, 28)}</div>{line(180, 10)}</section>)}</div></div>
    <section className="card chartCard">{line(150)}<div className="skeleton-value">{line(75, 28)}</div><div className="chartArea"><ChartSkeleton sentiment /></div></section>
      <section className="card brand-perception">{line(150)}<div className="brand-perception-content"><div className="sentiment-overview"><div className="skeleton-donut skeleton" /><div className="sentiment-key">{[0, 1, 2, 3].map(index => <span key={index}>{line(65, 10)}</span>)}</div></div>
        <div className="sentiment-intent">{line(120)}{[0, 1, 2].map(index => <div className="sentiment-intent-row" key={index}>{line(150)}<div className="coverage-track skeleton" /></div>)}</div></div></section></div>
    <section className="card brand-attention">{line(170)}<div className="skeleton-value">{line(300, 10)}</div>
      <div className="brand-attention-rows">{[0, 1, 2].map(index => <div className="brand-attention-row" key={index}>{line(24, 24)}<div className="attention-copy">{line(170)}<div className="skeleton-value">{line(290, 10)}</div></div>{line(30, 24)}</div>)}</div></section>
    <div className="brand-two-columns">{[0, 1].map(index => <section className="card" key={index}>{line(220)}<div className="skeleton-demand">{[0, 1, 2, 3].map(row => <div key={row}>{line(130, 10)}<div className="coverage-track skeleton" /></div>)}</div></section>)}</div>
  </div>;
};
