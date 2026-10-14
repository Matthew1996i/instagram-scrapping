'use client';
import { Skeleton } from 'antd';

const line = (width: number | string, height = 12) => <Skeleton.Input active style={{ width, height, minWidth: 0, maxWidth: '100%' }} />;
export function CommentsModalSkeleton() {
  return <div className="comments-analysis-layout" role="status" aria-label="Carregando comentários">
    <section className="comments-panel"><h3>{line(125)}</h3><div className="comments-panel-list">
      {[0, 1, 2, 3].map(index => <article className="audience-comment" key={index}><header><Skeleton.Avatar active size={26} />{line(120, 10)}</header>
        <div className="skeleton-value">{line('90%', 12)}</div>{line('60%', 12)}<div className="skeleton-value">{line(120, 9)}</div></article>)}
    </div></section>
    <section className="sentiment-panel"><h3>{line(150)}</h3><div className="sentiment-chart skeleton-sentiment"><div className="skeleton-donut" /></div>
      <div className="sentiment-key">{[0, 1, 2, 3].map(index => <span key={index}>{line(85, 10)}</span>)}</div>
      <div className="sentiment-intent">{line(120)}{[0, 1, 2].map(index => <div className="sentiment-intent-row" key={index}><div>{line(110, 10)}{line(24, 10)}</div><div className="coverage-track skeleton" /></div>)}</div>
    </section>
  </div>;
}
