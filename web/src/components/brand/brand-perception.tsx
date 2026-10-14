'use client';
import { useState } from 'react';
import { CommentEvidence, type EvidenceRow } from '@/components/audience/comment-evidence';
import { Result } from 'antd';
import { SentimentBreakdown } from '@/components/audience/sentiment-panel';
import type { BrandAudience } from '@/services/brand/brand.types';
export const BrandPerception = ({ data }: { data: BrandAudience }) => {
  const analysis = data.analysis;
  const [selection, setSelection] = useState<EvidenceRow | null>(null);
  const labels: Record<string, string> = { positive: 'Elogios à marca', negative: 'Críticas à marca', neutral: 'Comentários neutros', unclear: 'Sem classificação conclusiva', pricing: 'Preço e orçamento', booking: 'Agendamento', contact: 'Contato e localização' };
  return <section className="card brand-perception"><h2>Percepção da marca</h2><p className="section-description">Sentimento dos comentários do público no período.</p>
    {analysis?.status !== 'completed' ? <Result status="info" title="Percepção indisponível para este período" /> : !analysis.total ? <Result status="info" title="Nenhum comentário no período" /> :
      <div className="brand-perception-content"><SentimentBreakdown sentiment={analysis.sentiment} total={analysis.total} signals={analysis.signals} onFilter={filter => { const key = filter.sentiment ?? filter.intent; if (key) setSelection({ key, label: labels[key] }); }} /></div>}
    <CommentEvidence data={data} analysis={analysis} rows={[]} selection={selection} onClose={() => setSelection(null)} />
  </section>;
};
