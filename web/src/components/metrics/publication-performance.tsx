'use client';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { useOperationError } from '@/components/layout/use-operation-error';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink } from 'lucide-react';
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { readBrandPublicationPerformance } from '@/services/brand/brand.actions';
import { readPublicationPerformance } from '@/services/profiles/profiles.actions';
import type { PublicationPerformance } from '@/services/profiles/profiles.types';
import { number, date } from '@/shared/format';
import './publication-performance.css';
const value = (metric: number | null) => metric === null ? '—' : number(metric);
const cache = new Map<string, PublicationPerformance[]>();
const requests = new Map<string, Promise<PublicationPerformance[]>>();
const chartMetrics = [
  ['likes', 'Curtidas', '#87c83f'], ['comments', 'Comentários', '#647a8c'],
  ['views', 'Visualizações', '#9b6bcc'], ['plays', 'Reproduções', '#cf8f36'],
  ['shares', 'Compartilhamentos', '#269b97'], ['saves', 'Salvamentos', '#ce6286'],
  ['reposts', 'Reposts', '#707070'],
] as const;
const PerformanceChart = ({ post }: { post: PublicationPerformance }) => {
  const [anchor, setAnchor] = useState<{ left: number; top: number }>();
  useEffect(() => {
    const clear = () => setAnchor(undefined);
    window.addEventListener('scroll', clear, true); window.addEventListener('resize', clear);
    return () => { window.removeEventListener('scroll', clear, true); window.removeEventListener('resize', clear); };
  }, []);
  const positionTooltip = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setAnchor({ left: Math.max(12, Math.min(rect.right - 260, window.innerWidth - 272)),
      top: rect.top >= 260 ? rect.top - 248 : Math.min(rect.bottom + 8, window.innerHeight - 248) });
  };
  const available = chartMetrics.filter(([key]) => post.history.some(point => point[key] != null));
  const initial = Object.fromEntries(available.map(([key]) => [key, post.history.find(point => point[key] != null)?.[key] ?? 0]));
  const maximum = Object.fromEntries(available.map(([key]) => [key, Math.max(1, ...post.history.map(point => (point[key] ?? initial[key]) - initial[key]))]));
  const points = post.history.map(point => ({ ...point, ...Object.fromEntries(available.map(([key]) => [`${key}Trend`, point[key] == null ? null : (point[key]! - initial[key]) / maximum[key] * 100])) }));
  return <div className="performance-sparkline" onMouseEnter={positionTooltip} onMouseMove={positionTooltip} onMouseLeave={() => setAnchor(undefined)}>{points.length > 1 && available.length ?
    <ResponsiveContainer width="100%" height={28}><LineChart data={points}>
      <XAxis dataKey="at" hide /><YAxis hide domain={[0, 100]}/>
      <Tooltip allowEscapeViewBox={{ x: true, y: true }} wrapperStyle={{ zIndex: 1000, pointerEvents: 'none' }}
        content={({ active, payload, label }) => active && payload?.length && anchor ? createPortal(<div className="performance-tooltip" style={{ position: 'fixed', left: anchor.left, top: Math.max(12, anchor.top), width: 260, boxSizing: 'border-box', zIndex: 10000, pointerEvents: 'none' }}>
          <span>{date(String(label))}</span>
          {chartMetrics.map(([key, name, color]) => <div key={key} style={{ display: 'flex', gap: 16, justifyContent: 'space-between' }}>
            <span style={{ color }}>{name}</span><strong>{value(payload[0].payload[key] ?? null)}</strong>
          </div>)}
        </div>, document.body) : null}/>
      {available.map(([key, name, color]) => <Line key={key} dataKey={`${key}Trend`} name={name} stroke={color}
        strokeWidth={1.5} dot={false} connectNulls={false} isAnimationActive={false}/>)}
    </LineChart></ResponsiveContainer> : <span>Sem histórico suficiente</span>}
    <small title="Variação desde a primeira coleta, em escala relativa por métrica. O tooltip mostra os totais reais de cada coleta.">Evolução no período</small>
  </div>;
};
const PerformanceColumns = ({ ranked = false }: { ranked?: boolean }) => <div className="performance-columns" aria-hidden="true">
  <span>{ranked ? 'Nº' : ''}</span><span>Publicação</span><div className="performance-column-metrics"><span>Interações</span><span>Curtidas</span><span>Comentários</span><span>Visualizações</span></div><span>Evolução no período</span><span />
</div>;
export const PublicationPerformanceList = ({ username = '', from, to, brand = false, unit = '', scope = '' }: { username?: string; from: string; to: string; brand?: boolean; unit?: string; scope?: string }) => {
  const { context } = useWorkspace();
  const key = `${context?.user.id}:${context?.workspace.id}:${JSON.stringify(context?.workspace.grants)}:${brand ? 'brand:' + scope + ':' + unit : username}:${from}:${to}`;
  const [result, setResult] = useState<{ key: string; posts: PublicationPerformance[] }>();
  const [errorKey, setErrorKey] = useState('');
  useOperationError(errorKey, 'Não foi possível carregar as métricas das publicações.');
  const [page, setPage] = useState(1);
  const sentinel = useRef<HTMLDivElement>(null);
  const posts = result?.key === key ? result.posts : cache.get(key);
  useEffect(() => {
    setPage(1); if (cache.has(key)) return;
    let disposed = false;
    if (!requests.has(key)) requests.set(key, brand ? readBrandPublicationPerformance(from, to, unit) : readPublicationPerformance(username, from, to));
    requests.get(key)!.then(posts => {
      if (cache.size >= 20) cache.delete(cache.keys().next().value!);
      cache.set(key, posts); if (!disposed) setResult({ key, posts });
    }).catch(() => { if (!disposed) setErrorKey(key); }).finally(() => requests.delete(key));
    return () => { disposed = true; };
  }, [username, from, to, key, brand, unit]);
  useEffect(() => {
    if (!posts || page * 20 >= posts.length || !sentinel.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setPage(current => current + 1);
    }, { rootMargin: '180px' });
    observer.observe(sentinel.current); return () => observer.disconnect();
  }, [posts, page, key]);
  const top = posts?.filter(post => post.interactions !== null).sort((a, b) => b.interactions! - a.interactions! || a.shortcode.localeCompare(b.shortcode)).slice(0, 10) ?? [];
  const row = (post: PublicationPerformance, rank?: number) => <article className="performance-row" key={post.shortcode}>
    <span className="performance-rank" aria-hidden={!rank}>{rank ?? ''}</span>
    <div className="performance-publication">
      <div><strong title={post.media?.caption || post.media?.title || 'Publicação'}>{post.media?.caption?.slice(0, 90) || post.media?.title || 'Publicação'}</strong><span>{date(post.media?.publishedAt || '')} · {post.type === 'reel' ? 'Reel' : 'Post'}</span></div>
    </div>
    <dl className="performance-metrics">{[['Interações', post.interactions], ['Curtidas', post.likes], ['Comentários', post.comments], ['Visualizações', post.views]].map(([label, metric]) => <div key={String(label)}><dt>{label}</dt><dd>{value(metric as number | null)}</dd></div>)}</dl>
    <PerformanceChart post={post}/>
    <a className="performance-instagram-link" href={`https://www.instagram.com/p/${encodeURIComponent(post.shortcode)}/`} target="_blank" rel="noopener noreferrer" aria-label="Abrir publicação no Instagram" title="Abrir no Instagram"><ExternalLink size={14} strokeWidth={1.7} /></a>
  </article>;
  return <div className="publication-performance"><section className="card"><div className="performance-heading"><h3>10 publicações com mais interações</h3><p>Publicadas no período selecionado · ranking por curtidas + comentários</p></div>
    {!!top.length && <PerformanceColumns ranked />}{!posts ? <p className="empty">{errorKey === key ? 'Não foi possível carregar as publicações.' : 'Carregando desempenho das publicações…'}</p> : !top.length ? <p className="empty">Sem métricas coletadas neste período para formar o ranking.</p> : top.map((post, index) => row(post, index + 1))}
  </section><section className="card"><div className="performance-heading"><h3>Publicações do período <span>{posts ? number(posts.length) : ''}</span></h3><p>Métricas acumuladas até a última coleta dentro do filtro. Dados não coletados aparecem como —.</p></div>
    {!!posts?.length && <PerformanceColumns />}<div className="performance-list" aria-label="Publicações do período">
    {posts && !posts.length ? <p className="empty">Nenhuma publicação no período selecionado.</p> : posts?.slice(0, page * 20).map(post => row(post))}
    {posts && page * 20 < posts.length && <div ref={sentinel} className="performance-load-more" role="status">Carregando mais publicações…</div>}
    </div>
  </section></div>;
};
