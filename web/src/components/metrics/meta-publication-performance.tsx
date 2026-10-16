'use client';
import { Image, Table } from 'antd';
import type { TableProps } from 'antd';
import type { ConnectedProfileDetails } from '@/services/connections/connections.types';
import { ProfileMediaImage } from '@/components/profiles/profile-media-image';
import { date, number } from '@/shared/format';
import { DemographicInfo } from '@/components/demographics/demographic-info';
import { MetricLoadingShape } from '@/components/charts/metric-loading-shape';
import './meta-publications-table.css';
type Publication = ConnectedProfileDetails['publications'][number];
const interactions = (publication: Publication) => publication.likes !== null && publication.comments !== null ? publication.likes + publication.comments : null;
const formats: Record<string, string> = { VIDEO: 'Vídeo', CAROUSEL_ALBUM: 'Carrossel', IMAGE: 'Imagem' };
export function MetaPublicationPerformance({ profile, from, to, loading = false }: { loading?: boolean; profile: ConnectedProfileDetails; from: number; to: number }) {
  const period = profile.publications.filter(publication => publication.publishedAt && Date.parse(publication.publishedAt) >= from && Date.parse(publication.publishedAt) <= to);
  const ranked = profile.publications.filter(publication => interactions(publication) !== null)
    .sort((first, second) => interactions(second)! - interactions(first)!).slice(0, 10);
  const columns: NonNullable<TableProps<Publication>['columns']> = [
    { title: 'Publicação', key: 'publication', width: 260, render: (_, publication) => <div className="meta-publication-identity">
      <span className="meta-publication-photo">{publication.imageUrl && <ProfileMediaImage src={publication.imageUrl} alt="Publicação do Instagram" />}</span>
      <span className="meta-publication-caption" title={publication.caption}>{publication.caption || 'Sem legenda'}</span>
    </div> },
    { title: 'Publicado em', key: 'publishedAt', width: 130, render: (_, publication) => date(publication.publishedAt) },
    { title: 'Formato', key: 'format', width: 80, render: (_, publication) => publication.type ? formats[publication.type] || publication.type : '—' },
    { title: 'Curtidas', key: 'likes', width: 55, align: 'right', render: (_, publication) => number(publication.likes) },
    { title: 'Comentários', key: 'comments', width: 85, align: 'right', render: (_, publication) => number(publication.comments) },
    { title: 'Curtidas + comentários', key: 'interactions', width: 135, align: 'right', render: (_, publication) => number(interactions(publication)) },
  ];
  const table = (rows: Publication[], ranking: boolean) => loading ? <div className="meta-publications-loading"><MetricLoadingShape variant="table" /></div> :
    <Image.PreviewGroup><Table<Publication> size="small" rowKey="id" dataSource={rows} pagination={false} scroll={{ x: 720 }}
      columns={ranking ? [{ title: 'Posição', key: 'rank', width: 55, align: 'right', render: (_, __, index) => index + 1 }, ...columns] : columns}
      locale={{ emptyText: 'Nenhuma publicação disponibilizada pela Meta.' }} /></Image.PreviewGroup>;
  return <div className="meta-publications-tables">
    <section className="card"><div className="meta-publications-heading"><h3>10 publicações com mais interações</h3><DemographicInfo label="Sobre o ranking das publicações">Ranking por curtidas e comentários entre as {number(profile.publications.length)} publicações mais recentes retornadas pela Meta. Não inclui compartilhamentos e salvamentos.</DemographicInfo></div>
      {table(ranked, true)}</section>
    <section className="card"><div className="meta-publications-heading"><h3>Publicações do período</h3><DemographicInfo label="Sobre as métricas das publicações">Publicações retornadas pela Meta com data dentro do período selecionado. Os valores são acumulados de cada publicação.</DemographicInfo></div>
      {table(period, false)}</section>
  </div>;
}
