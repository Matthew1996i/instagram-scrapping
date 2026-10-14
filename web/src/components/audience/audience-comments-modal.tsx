'use client';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { useOperationError } from '@/components/layout/use-operation-error';

import { useEffect, useMemo, useState } from 'react';
import { Modal } from 'antd';
import { MessageCircle } from 'lucide-react';
import type { AudienceCell, CellComments, ProfileAudience } from '@/services/profiles/profiles.types';
import { readCellComments } from '@/services/profiles/profiles.actions';
import { loadedCellData } from './cell-data';
import { CommentsModalSkeleton } from './comments-modal-skeleton';
import { AudienceComment } from './audience-comment';
import { filterComments, type CommentFilter } from './comment-filters';
import { SentimentPanel } from './sentiment-panel';
import { date, number } from '@/shared/format';

const cache = new Map<string, CellComments>();
const requests = new Map<string, Promise<CellComments>>();

export function AudienceCommentsModal({ username, from, to, cell, weekday, onClose, source = 'local', periodData }: {
  username: string; from: string; to: string; cell: AudienceCell; weekday: string; refreshKey: number; source?: string; periodData?: ProfileAudience; onClose: () => void;
}) {
  const { context } = useWorkspace();
  const key = `${context?.user.id}:${context?.workspace.id}:${JSON.stringify(context?.workspace.grants)}:${source}:audience-v4:${username}:${from}:${to}:${cell.day}:${cell.hour}`;
  const [result, setResult] = useState<{ key: string; data: CellComments } | null>(null);
  const [error, setError] = useState(false);
  useOperationError(error, 'Não foi possível carregar os comentários.');
  const loaded = useMemo(() => loadedCellData(periodData, cell), [periodData, cell.day, cell.hour]);
  const comments = loaded ?? (result?.key === key ? result.data : cache.get(key) ?? null);
  useEffect(() => {
    if (loaded || cache.has(key)) return;
    let disposed = false;
    setError(false);
    if (!requests.has(key)) requests.set(key, readCellComments(username, from, to, cell, 1));
    requests.get(key)!.then(data => {
      if (cache.size >= 50) cache.delete(cache.keys().next().value!);
      cache.set(key, data);
      if (!disposed) setResult({ key, data });
    }).catch(() => { if (!disposed) setError(true); }).finally(() => requests.delete(key));
    return () => { disposed = true; };
  }, [username, from, to, cell.day, cell.hour, key, loaded]);
  const [filter, setFilter] = useState<CommentFilter>({});
  useEffect(() => { setFilter({}); }, [key]);
  const analysis = comments?.analysis;
  const classifications = analysis?.comments ?? periodData?.analysis?.comments;
  const visible = filterComments(comments?.items ?? [], classifications, filter);
  const title = <div className="comments-modal-heading"><h2>{weekday} <span>· {String(cell.hour).padStart(2, '0')}h–{String(cell.hour).padStart(2, '0')}h59</span></h2>
    <p>{date(from)}–{date(to)} · horário de São Paulo</p></div>;
  return <Modal destroyOnHidden open onCancel={onClose} footer={null} width={1040} centered title={title} className="audience-comments-modal">
    {error && !comments ? <div className="card empty">Comentários indisponíveis no momento.</div> : !comments ? <CommentsModalSkeleton /> :
    <div className="comments-analysis-layout">
      <section className="comments-panel" aria-label="Comentários da faixa selecionada">
        <h3><MessageCircle size={15} strokeWidth={1.7} />Comentários <span>{number(visible.length)}</span></h3>
        {(filter.sentiment || filter.intent) && <div className="comment-filter-summary">{number(visible.length)} de {number(comments.total)} comentários<button type="button" onClick={() => setFilter({})}>Limpar filtros</button></div>}
        <div className="comments-panel-list">
          {!visible.length ? <p className="empty">Nenhum comentário corresponde à seleção.</p> : visible.map(comment => <AudienceComment comment={comment} key={comment.id} />)}
        </div>
      </section>
      <SentimentPanel analysis={analysis} filter={filter} onFilter={classifications ? setFilter : undefined} />
    </div>}
  </Modal>;
}
