'use client';
import { ArrowRight, CalendarClock, MessageCircleWarning, MessagesSquare } from 'lucide-react';
import type { AttentionKind, BrandAudience } from '@/services/brand/brand.types';
import { brandEvidence } from '@/services/brand/brand-insights';
import { number } from '@/shared/format';
export const attentionLabels = { unanswered: 'Dúvidas sem resposta', booking: 'Agendamentos sem retorno', negative: 'Comentários negativos' };
export const BrandAttention = ({ data, onSelect }: { data: BrandAudience; onSelect: (kind: AttentionKind) => void }) => {
  const rows = [
    { kind: 'unanswered', icon: <MessagesSquare size={18} />, description: 'Perguntas que aguardam uma resposta pública.', action: 'Ver dúvidas' },
    { kind: 'booking', icon: <CalendarClock size={18} />, description: 'Pedidos de agendamento ainda sem retorno público.', action: 'Ver pedidos' },
    { kind: 'negative', icon: <MessageCircleWarning size={18} />, description: 'Relatos de insatisfação para entender e acompanhar.', action: 'Ver comentários' },
  ] as const;
  return <section className="card brand-attention"><h2>Precisa de atenção</h2><p className="section-description">Veja as conversas que pedem uma ação da sua equipe.</p>
    <div className="brand-attention-rows">{rows.map(row => {
      const available = row.kind === 'unanswered' ? Boolean(data.questions.evidence) : data.analysis?.status === 'completed';
      const count = available ? brandEvidence(data, row.kind).length : null;
      return <button type="button" key={row.kind} disabled={!count} onClick={() => onSelect(row.kind)} className={`brand-attention-row ${row.kind}`}>
        <span className="attention-icon">{row.icon}</span><span className="attention-copy"><strong>{attentionLabels[row.kind]}</strong><small>{row.description}</small></span>
        <span className="attention-quantity"><strong className="attention-count">{number(count)}</strong><small>comentários</small></span><span className="attention-action">{row.action}<ArrowRight size={15} /></span>
      </button>;
    })}</div>
    <p className="audience-note">Um comentário pode aparecer em mais de uma situação. Respostas por mensagem privada não entram nesta análise.</p>
  </section>;
};
