'use client';

import { Skeleton } from 'antd';
import { ChartSkeleton } from './chart-skeleton';
import './dashboard-density.css';

const line = (width: number, height = 12) => <Skeleton.Input active size="small" style={{ width, height, minWidth: 0 }} />;

export const DashboardSkeleton = () => {
  return <div className="dashboard-skeleton dashboard-density" role="status" aria-label="Carregando métricas"><div className="audience-business-dashboard">
    <div className="dashboard-overview"><div className="dashboard-summary-column"><div className="publication-kpis">
      {[0, 1, 2, 3].map(index => <section className="card kpi-card" key={index}>{line(130)}<div className="skeleton-value">{line(75, 28)}</div>{line(170, 10)}</section>)}
    </div></div>
    <div className="audience-dashboard profile-trend-charts"><section className="card chartCard followersChart">
      <div className="chart-heading">{line(150)}<div className="skeleton-value">{line(90, 28)}</div></div>
      <div className="growth-comparison">{[0, 1].map(index => <div className="growth-comparison-item" key={index}>{line(110)}<div className="skeleton-value">{line(100, 20)}</div>{line(130, 10)}</div>)}</div>
      <div className="chartArea"><ChartSkeleton /></div>
    </section><section className="card chartCard comments-trend-chart"><div className="chart-heading">{line(150)}<div className="skeleton-value">{line(90, 28)}</div>{line(170, 10)}</div><div className="chartArea"><ChartSkeleton sentiment /></div></section></div></div>
    <div className="audience-analysis-grid">
      <section className="card audience-heatmap"><div className="sectionHead">{line(180)}{line(65, 10)}</div>{line(280, 10)}
        <div className="heatmap-scroll skeleton-heatmap"><div className="heatmap-grid"><span />{Array.from({ length: 24 }, (_, hour) => <span key={hour} className="skeleton-hour" />)}
          {Array.from({ length: 7 }, (_, day) => <div className="heatmap-row" key={day}><span className="skeleton-hour" />{Array.from({ length: 24 }, (_, hour) => <span className="heatmap-cell skeleton-cell" key={hour} />)}</div>)}
        </div></div><div className="heatmap-footer">{line(170, 10)}{line(230, 10)}</div>
      </section>
      <div className="audience-detail-grid">
        <section className="card">{line(170)}<div className="skeleton-value">{line(180, 10)}</div><div className="audience-bar-chart"><ChartSkeleton bars /></div></section>
        <section className="card audience-demand">{line(130)}<div className="skeleton-value">{line(210, 10)}</div><div className="skeleton-demand skeleton-demand-topics">
          {[85, 60, 35, 70, 40, 55, 30, 45].map(width => <div key={width}><div className="skeleton-demand-label">{line(120, 10)}{line(18, 10)}</div><div className="coverage-track"><span className="skeleton" style={{ width: `${width}%` }} /></div></div>)}
        </div></section>
        <section className="card audience-response">{line(190)}<div className="skeleton-value">{line(180, 10)}</div><div className="skeleton-service">
          {[0, 1].map(index => <div key={index}>{line(160, 10)}<div className="skeleton-value">{line(80, 24)}</div>{index === 0 && line(150, 10)}</div>)}
          {line(240, 10)}
        </div></section>
      </div>
    </div>
  </div></div>;
};
