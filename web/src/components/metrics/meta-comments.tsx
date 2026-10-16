'use client';
import { Button, Popconfirm, Table } from 'antd';
import { useAppQuery } from '@/core/query/use-app-query';
import { fetchConnectedComments, fetchCommentSentiment } from '@/services/connections/connections.client';
import type { ConnectedComment } from '@/services/connections/comments.types';
import { useOperationError } from '@/components/layout/use-operation-error';
import { MetricLoadingShape } from '@/components/charts/metric-loading-shape';
import { DemographicInfo } from '@/components/demographics/demographic-info';
import { date, number } from '@/shared/format';
import { AudienceInsights } from '@/components/audience/audience-insights';
import { AudienceFeedback } from '@/components/audience/comment-evidence';
import { CommentWordCloud } from './comment-word-cloud';
import { CommentsChart } from './comments-chart';
import { officialCommentAudience } from '@/shared/official-comment-audience';
import dayjs from '@/shared/dayjs';
import './meta-comments.css';
export function MetaComments({ username, from, to, reconnect, reconnecting }: { username: string; from: string; to: string; reconnect?: () => void; reconnecting: boolean }) {
  const query = useAppQuery('profiles', ['official-comments', username, from, to], () => fetchConnectedComments(username, from, to), { staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, retry: 1 });
  const sentiment = useAppQuery('profiles', ['official-comment-sentiment', username, from, to], () => fetchCommentSentiment(username, from, to), { staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, retry: false });
  useOperationError(query.error?.message);
  const comments = query.isError ? [] : query.data?.comments || [];
  const unavailable = query.isError || query.data?.status === 'permission_required' || query.data?.status === 'unavailable';
  const data = officialCommentAudience(username, comments, from, to, sentiment.isError ? undefined : sentiment.data);
  return <div className="meta-comments meta-native-comments">
    {query.data?.status === 'permission_required' && <div className="card meta-insights-access"><h3>Autorize a leitura dos comentários</h3>{reconnect && <Popconfirm title="Renovar a autorização do Instagram?" description="O Instagram solicitará acesso aos comentários da sua conta." okText="Reconectar" cancelText="Cancelar" onConfirm={reconnect}><Button loading={reconnecting}>Reconectar Instagram</Button></Popconfirm>}</div>}
    {query.isPending ? <div className="meta-comments-loading"><section className="card chartCard"><MetricLoadingShape variant="area" /></section><section className="card chartCard"><MetricLoadingShape variant="horizontal" /></section></div> : unavailable ? <section className="card empty">Não foi possível consultar os comentários deste período.</section> : <>
      <AudienceInsights username={username} data={data} refreshKey={0}><CommentsChart comments={data.comments || []} analysis={data.analysis} range={[dayjs(from), dayjs(to)]} /></AudienceInsights>
      {sentiment.isPending && <div role="status" className="card"><MetricLoadingShape variant="horizontal" /></div>}
      {(sentiment.data?.coverage === 'partial' || query.data?.status === 'partial') && <small>Cobertura parcial dos comentários informados pela Meta.</small>}
      <div className="dashboard-context-grid"><AudienceFeedback data={data} /><CommentWordCloud comments={data.comments || []} height={220} /></div>
    </>}
    <section className="card meta-comment-table"><div className="meta-publications-heading"><h3>Comentários das suas publicações <DemographicInfo label="Sobre a cobertura dos comentários">Comentários e respostas oficiais nas até 100 publicações mais recentes. Contas de autores ausentes na resposta da Meta aparecem como não informadas. A consulta é limitada a 5.000 comentários lidos; cobertura incompleta é indicada.</DemographicInfo></h3>{query.data?.status === 'partial' && <small>Cobertura parcial</small>}</div>
      {query.isPending ? <MetricLoadingShape variant="table" /> : <Table<ConnectedComment> rowKey="id" size="small" dataSource={comments} pagination={{ pageSize: 10, showSizeChanger: false }} scroll={{ x: 700 }} locale={{ emptyText: unavailable ? 'Comentários indisponíveis.' : 'Nenhum comentário recebido neste período.' }} columns={[
        { title: 'Quem comentou', key: 'author', width: 160, render: (_, row) => row.username ? `@${row.username}` : 'Não informado' },
        { title: 'Comentário', dataIndex: 'text', key: 'text', render: (text, row) => <span>{row.parentId && <small>Resposta · </small>}{text}</span> },
        { title: 'Publicação', dataIndex: 'caption', key: 'publication', ellipsis: true, width: 220 },
        { title: 'Recebido em', key: 'date', width: 150, render: (_, row) => date(row.createdAt) },
        { title: 'Curtidas', key: 'likes', align: 'right', width: 80, render: (_, row) => number(row.likes) },
      ]} />}
    </section>
  </div>;
}
