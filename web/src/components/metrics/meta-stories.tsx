'use client';
import { useState } from 'react';
import { Image, Segmented, Table, type TableProps } from 'antd';
import { useAppQuery } from '@/core/query/use-app-query';
import { fetchConnectedStories } from '@/services/connections/connections.client';
import type { ConnectedStory, StoryMetrics } from '@/services/connections/stories.types';
import { useOperationError } from '@/components/layout/use-operation-error';
import { DemographicInfo } from '@/components/demographics/demographic-info';
import { MetricLoadingShape } from '@/components/charts/metric-loading-shape';
import { summarizeStories } from '@/shared/story-summary';
import { Skeleton } from 'antd';
import { ProfileMediaImage } from '@/components/profiles/profile-media-image';
import { date, number } from '@/shared/format';
export function MetaStories({ username, from, to }: { username: string; from: string; to: string }) {
  const [mode, setMode] = useState('performance');
  const query = useAppQuery('profiles', ['stories', username, from, to], () => fetchConnectedStories(username, from, to), { staleTime: 0, retry: 3, retryDelay: (attempt: number) => (attempt + 1) * 1000, refetchOnMount: 'always', refetchOnWindowFocus: true });
  useOperationError(query.error?.message);
  const data = query.isError ? undefined : query.data;
  const summary = summarizeStories(data?.stories || []);
  const metrics: Array<[string, keyof StoryMetrics]> = mode === 'performance'
    ? [['Visualizações', 'views'], ['Alcance', 'reach'], ['Respostas', 'replies'], ['Compartilhamentos', 'shares'], ['Interações', 'total_interactions'], ['Visitas ao perfil', 'profile_visits'], ['Seguidores gerados', 'follows']]
    : [['Avançar', 'forward'], ['Voltar', 'back'], ['Saídas', 'exits'], ['Próximo story', 'next']];
  const columns: NonNullable<TableProps<ConnectedStory>['columns']> = [
    { title: 'Story', key: 'story', width: 220, render: (_, story) => <div className="meta-publication-identity"><span className="meta-publication-photo">{story.imageUrl && <ProfileMediaImage src={story.imageUrl} alt="Story do Instagram" />}</span><span className="meta-publication-caption">{story.caption || (story.type === 'VIDEO' ? 'Story em vídeo' : 'Story em imagem')}</span></div> },
    { title: 'Publicado em', key: 'publishedAt', width: 140, render: (_, story) => date(story.publishedAt) },
    ...metrics.map(([title, key]) => ({ title, key, width: 125, align: 'right' as const, render: (_: unknown, story: ConnectedStory) => number(story.metrics[key]) })),
  ];
  return <section className="card meta-stories"><div className="meta-stories-heading"><div className="meta-publications-heading"><h3>Stories</h3><DemographicInfo label="Sobre os stories">Histórico oficial coletado nas consultas do Lince. Stories ativos vêm da Meta; os expirados usam a última coleta disponível. Stories expirados antes da primeira coleta não são recuperáveis.</DemographicInfo></div>
    <Segmented value={mode} onChange={setMode} options={[{ label: 'Desempenho', value: 'performance' }, { label: 'Navegação', value: 'navigation' }]} /></div>
    <div className="story-summary-grid">{[['Total de stories', summary.count], ['Visualizações', summary.views], ['Média por story', summary.averageViews], ['Saídas', summary.exits], ['Respostas', summary.replies], ['Voltar', summary.back], ['Avançar', summary.forward], ['Alcance somado', summary.reach]].map(([label, value]) => <div key={String(label)}><span>{label}{label === 'Alcance somado' && <DemographicInfo label="Como o alcance dos stories é somado">Soma dos alcances individuais. Uma pessoa pode aparecer em mais de um story; não é alcance único do período.</DemographicInfo>}</span><strong>{query.isPending ? <Skeleton.Input active size="small" style={{ width: 45, height: 22 }} /> : number(typeof value === 'number' ? value : null)}</strong></div>)}</div>
    {query.isPending ? <div className="meta-publications-loading"><MetricLoadingShape variant="table" /></div> : <Image.PreviewGroup><Table<ConnectedStory> size="small" rowKey="id" dataSource={data?.stories || []} columns={columns} pagination={false} scroll={{ x: 900 }} locale={{ emptyText: query.isError ? 'Não foi possível consultar os stories.' : 'Nenhum story coletado neste período.' }} /></Image.PreviewGroup>}
  </section>;
}
