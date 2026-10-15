'use client';
import { Eye, Heart, MessageCircle, Percent, Share2 } from 'lucide-react';
import { readProfileDashboard } from '@/services/profiles/profiles.actions';
import { useAppQuery } from '@/core/query/use-app-query';
import { publicationKpis } from '@/services/profiles/profile-kpis';
import { number } from '@/shared/format';
import { KpiCard } from './kpi-card';
import { PublicationMix } from './publication-mix';

export function ProfileInsights({ username, followers, reportedPosts }: {
  username: string; followers: number | null; reportedPosts: number | null;
}) {
  const query = useAppQuery('profiles', ['dashboard', username], () => readProfileDashboard(username));
  const data = query.data;
  if (query.isPending) return <section className="section"><div className="card" role="status">Carregando indicadores de publicações…</div></section>;
  if (!data) return <section className="section" aria-label="Indicadores de publicações"><div className="card">
    <h2>Indicadores de publicações</h2><p className="empty">Os indicadores estão indisponíveis no momento. Tente atualizar a página.</p>
  </div></section>;
  const kpis = publicationKpis(data, followers);
  const context = (known: number) => `${number(known)} de ${number(kpis.publications)} publicações com essa métrica`;
  const coverage = reportedPosts !== null && reportedPosts > 0
    ? Math.min(100, kpis.publications / reportedPosts * 100) : null;
  return <section className="section" aria-labelledby="performance-title">
    <div className="sectionHead"><div><h2 id="performance-title">Desempenho das publicações</h2>
      <p className="section-description">Métricas atuais de todas as publicações disponíveis no painel, sem as excluídas.</p></div></div>
    <div className="publication-kpis">
      <KpiCard label="Curtidas" icon={<Heart size={16} />} value={number(kpis.likes)} context={context(data.totals?.likeCountKnown ?? 0)} />
      <KpiCard label="Comentários no Instagram" icon={<MessageCircle size={16} />} value={number(kpis.comments)} context={context(data.totals?.commentCountKnown ?? 0)} />
      <KpiCard label="Visualizações / reproduções" icon={<Eye size={16} />} value={number(kpis.views)} context={context(data.totals?.viewCountKnown ?? 0)} />
      <KpiCard label="Interação média por seguidores" icon={<Percent size={16} />}
        value={kpis.engagement === null ? '—' : `${kpis.engagement.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`}
        context={<><span>(Curtidas + comentários) médios ÷ seguidores atuais.</span>
          <span>{number(kpis.sample)} publicações com ambas as métricas{followers === 0 ? ' · base de seguidores zero' : ''}.</span></>} />
    </div>
    <div className="insight-grid">
      <div className="card collection-card"><h2>Cobertura das publicações</h2>
        <div className="coverage-value"><strong>{number(kpis.publications)}</strong><span>coletadas{reportedPosts !== null ? ` de ${number(reportedPosts)} informadas pelo Instagram` : ''}</span></div>
        {coverage !== null && <><div className="coverage-track" role="progressbar" aria-label="Cobertura das publicações" aria-valuenow={Math.round(coverage)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${coverage}%` }} /></div><small>{coverage.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% do total informado · totais capturados podem ser parciais</small></>}
        <div className="collection-details"><span>Comentários e respostas concluídos<strong>{number(kpis.complete)} / {number(kpis.publications)}</strong></span>
          <span><span><Share2 size={13} aria-hidden="true" /> Compartilhamentos capturados</span><strong>{number(kpis.shares)}</strong></span></div>
      </div>
      <PublicationMix types={data.types} total={kpis.publications} />
    </div>
  </section>;
}
