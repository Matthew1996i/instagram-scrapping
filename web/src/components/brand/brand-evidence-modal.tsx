'use client';
import { useState } from 'react';
import { filterComments, type CommentFilter } from '@/components/audience/comment-filters';
import { Modal } from 'antd';
import { MessageCircle } from 'lucide-react';
import { AudienceComment } from '@/components/audience/audience-comment';
import { SentimentPanel } from '@/components/audience/sentiment-panel';
import type { AttentionKind, BrandAudience } from '@/services/brand/brand.types';
import { brandEvidence } from '@/services/brand/brand-insights';
import { attentionLabels } from './brand-attention';
import { date, number } from '@/shared/format';
export function BrandEvidenceModal({ data, kind, onClose, handles = {} }: { handles?: Record<string, string>; data: BrandAudience; kind: AttentionKind; onClose: () => void }) {
  const comments = brandEvidence(data, kind);
  const [filter, setFilter] = useState<CommentFilter>({});
  const visible = filterComments(comments, data.analysis?.comments, filter);
  const service = new Map(data.questions.evidence?.map(item => [`${item.shortcode}:${item.id}`, item]));
  const classifications = new Map(data.analysis?.comments?.map(item => [item.id, item]));
  const sentiment = { positive: 0, neutral: 0, negative: 0, unclear: 0 };
  const signals = { pricing: 0, booking: 0, contact: 0 };
  for (const comment of comments) {
    const classified = classifications.get(comment.id);
    if (classified) {
      sentiment[classified.sentiment]++;
      for (const key of ['pricing', 'booking', 'contact'] as const) if (classified[key] === 'yes') signals[key]++;
    }
  }
  const complete = data.analysis?.status === 'completed' && comments.every(comment => classifications.has(comment.id));
  return <Modal destroyOnHidden open centered width={1040} onCancel={onClose} footer={null} className="audience-comments-modal brand-evidence-modal"
    title={<div className="comments-modal-heading"><h2>{attentionLabels[kind]} <span>· {number(comments.length)}</span></h2>
      <p>{date(data.from)}–{date(data.to)} · {data.brand}</p></div>}>
    <div className="comments-analysis-layout"><section className="comments-panel"><h3><MessageCircle size={15} strokeWidth={1.7} />Comentários<span>{number(visible.length)}</span></h3>
    {(filter.sentiment || filter.intent) && <div className="comment-filter-summary">{number(visible.length)} de {number(comments.length)} comentários<button type="button" onClick={() => setFilter({})}>Limpar filtros</button></div>}
    <div className="comments-panel-list brand-evidence-list">{!visible.length && <p className="empty">Nenhum comentário corresponde à seleção.</p>}{visible.map(comment => {
      const reply = service.get(`${comment.shortcode}:${comment.id}`);
      return <AudienceComment comment={comment} key={`${comment.shortcode}:${comment.id}`}>
        <div className="brand-comment-meta"><span>{comment.units.map(username => `@${handles[username] || username}`).join(' · ')}</span><span>{reply?.replies ? `${number(reply.replies)} respostas públicas` : 'Sem resposta pública registrada'}</span></div>
        {reply?.responses.map(response => <blockquote key={response.id}><strong>@{response.username}</strong><p>{response.text}</p><time>{date(response.createdAt)}</time></blockquote>)}
      </AudienceComment>;
    })}</div></section><SentimentPanel filter={filter} onFilter={complete ? setFilter : undefined} analysis={{ status: complete ? 'completed' : 'failed', total: comments.length, sentiment, signals }} /></div>
  </Modal>;
}
