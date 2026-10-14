'use client';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Select, Tooltip } from 'antd';
import { AudienceComment } from './audience-comment';
import type { ProfileAudience, PeriodAnalysis } from '@/services/profiles/profiles.types';
import { number } from '@/shared/format';
const feedbackLabels: Record<string, string> = { praise_results: 'Elogio aos resultados', praise_service: 'Elogio ao atendimento', praise_staff: 'Elogio à equipe', praise_price: 'Elogio ao preço e valor', praise_brand: 'Elogio à marca', criticism_results: 'Crítica aos resultados', criticism_service: 'Crítica ao atendimento', criticism_staff: 'Crítica à equipe', criticism_price: 'Crítica ao preço', criticism_brand: 'Crítica à marca' };
export type EvidenceRow = { key: string; label: string; count?: number; color?: string };
const mainCategory = (item: NonNullable<PeriodAnalysis['comments']>[number] | undefined) => {
  if (!item) return 'unclassified';
  if (item.sentiment === 'negative') return 'criticism';
  if (item.sentiment === 'positive') return 'praise';
  if (item.pricing === 'yes') return 'pricing';
  if (item.booking === 'yes') return 'booking';
  if (item.contact === 'yes') return 'contact';
  return item.purpose && item.purpose !== 'other' ? item.purpose : item.sentiment === 'unclear' ? 'unclassified' : 'other';
};
export const CommentEvidence = ({ data, analysis, rows, stacked = false, selection, onClose }: { selection?: EvidenceRow | null; onClose?: () => void; stacked?: boolean; data: ProfileAudience; analysis?: PeriodAnalysis | null; rows: EvidenceRow[] }) => {
  const [percentage, setPercentage] = useState(false);
  const [category, setCategory] = useState('');
  const [selected, setSelected] = useState<EvidenceRow | null>(null), [limit, setLimit] = useState(30);
  useEffect(() => { if (selection) { setSelected(selection); setCategory(''); setLimit(30); } }, [selection]);
  const matches = useMemo(() => {
    const classified = new Map(analysis?.comments?.map(item => [item.id, item]));
    return (data.comments ?? []).filter(comment => {
      const item = classified.get(comment.id), key = selected?.key;
      if (key?.startsWith('main:')) return mainCategory(item) === key.slice(5);
      if (key === 'apprehension') return item?.sentiment === 'neutral' && /\b(tenho.{0,15}(medo|receio)|estou.{0,15}(apreens|preocupad)|meu medo)\b/i.test(comment.text);
      if (key === 'anxiety') return /\b(ansios[ao]|ansiedade|expectativa|aguardando|n[aã]o vejo a hora)\b/i.test(comment.text) && !/\b(medo|receio)\b/i.test(comment.text);
      if (key === 'suggestions') return /\b(sugest[aã]o|sugiro|sugerir|poderiam|deveriam|seria (bom|legal|melhor)|que tal)\b/i.test(comment.text);
      if (!item || !key) return false;
      if (['positive', 'negative', 'neutral', 'unclear'].includes(key)) return item.sentiment === key;
      if (['pricing', 'booking', 'contact'].includes(key)) return item[key as 'pricing' | 'booking' | 'contact'] === 'yes';
      return item.topic === key;
    });
  }, [data.comments, analysis, selected]);
  const classifications = new Map(analysis?.comments?.map(item => [item.id, item]));
  const categories = [...new Set(matches.map(comment => classifications.get(comment.id)?.feedback).filter((key): key is string => !!key && !!feedbackLabels[key]))];
  const filtered = category ? matches.filter(comment => classifications.get(comment.id)?.feedback === category) : matches;
  const max = Math.max(1, ...rows.map(row => row.count ?? 0));
  const total = rows.reduce((sum, row) => sum + (row.count ?? 0), 0);
  const open = (row: EvidenceRow) => { setLimit(30); setCategory(''); setSelected(row); };
  return <>{stacked ? <>
    <div className="feedback-total"><strong>{number(total)}</strong><span>comentários no período</span><div className="feedback-value-toggle" role="group" aria-label="Formato dos valores"><button type="button" aria-pressed={!percentage} onClick={() => setPercentage(false)}>Qtd.</button><button type="button" aria-pressed={percentage} onClick={() => setPercentage(true)}>%</button></div></div>
    <div className="feedback-stacked" aria-label="Distribuição dos comentários por categoria principal">{rows.filter(row => row.count).map(row => <Tooltip key={row.key} title={`${row.label} · ${number(row.count)} comentários · ${(row.count! / total * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}>
      <button type="button" onClick={() => open(row)} style={{ width: `${row.count! / total * 100}%`, background: row.color }} aria-label={`${row.label}: ${number(row.count)} comentários`}><span>{row.count! / total >= .025 ? percentage ? `${(row.count! / total * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : number(row.count) : ''}</span></button>
    </Tooltip>)}</div>
    <div className="feedback-legend">{[
      { label: 'Avaliação da marca', keys: ['main:criticism', 'main:praise'] },
      { label: 'Dúvidas e intenção', keys: ['main:question', 'main:pricing', 'main:booking', 'main:contact', 'main:suggestion'] },
      { label: 'Experiências e contexto', keys: ['main:fear', 'main:expectation', 'main:experience', 'main:joke', 'main:other', 'main:unclassified'] },
    ].filter(group => rows.some(row => group.keys.includes(row.key) && (row.count ?? 0) > 0)).map(group => <div className="feedback-legend-group" key={group.label}><small>{group.label}</small><div>{rows.filter(row => group.keys.includes(row.key) && (row.count ?? 0) > 0).map(row => <Tooltip key={row.key} title={`${row.label} · ${number(row.count)} comentários`}><button type="button" disabled={!row.count} onClick={() => open(row)}><i style={{ background: row.color }}/><span>{row.label}</span></button></Tooltip>)}</div></div>)}</div>

  </> : <div className="demand-signals demand-topics">{rows.map(row => <button className="evidence-signal" type="button" key={row.key} disabled={row.count === undefined || !row.count} onClick={() => open(row)}>
    <span>{row.label}<strong>{number(row.count)}</strong></span>
    <div className="coverage-track"><span style={{ width: `${(row.count ?? 0) / max * 100}%`, background: row.color ?? 'var(--accent)' }}/></div>
  </button>)}</div>}

  <Modal destroyOnHidden open={selected !== null} onCancel={() => { setSelected(null); onClose?.(); }} footer={null} centered width={720} className="word-comments-modal" title={<div className="word-modal-heading"><span>{selected?.label}</span><small>{matches.length} comentários no período selecionado{selected?.key === 'suggestions' ? ' · identificados por expressões de sugestão' : ''}</small></div>}>
    {!!categories.length && <Select value={category} onChange={value => { setCategory(value); setLimit(30); }} style={{ width: '100%', marginTop: 16 }} options={[{ value: '', label: 'Todos os aspectos' }, ...categories.map(key => ({ value: key, label: `${feedbackLabels[key]} · ${matches.filter(comment => classifications.get(comment.id)?.feedback === key).length}` }))]} />}
    <div key={`${selected?.key}:${category}`} className="comments-panel-list" style={{ maxHeight: '65vh', overflowY: 'auto' }} onScroll={event => { const list = event.currentTarget; if (list.scrollHeight - list.scrollTop - list.clientHeight < 160) setLimit(value => Math.min(value + 30, filtered.length)); }}>
      {filtered.slice(0, limit).map(comment => <AudienceComment comment={comment} key={comment.id}>{classifications.get(comment.id)?.feedback && feedbackLabels[classifications.get(comment.id)!.feedback!] && <p style={{ marginTop: 8, fontSize: 11, color: 'var(--text-secondary)' }}>{feedbackLabels[classifications.get(comment.id)!.feedback!]}</p>}</AudienceComment>)}
      {!matches.length && <p className="empty">Nenhum comentário corresponde a esta categoria.</p>}
    </div>
  </Modal></>;
};
export const AudienceFeedback = ({ data }: { data: ProfileAudience }) => {
  const analysis = data.analysis;
  const classifications = new Map(analysis?.comments?.map(item => [item.id, item]));
  const counts = new Map<string, number>();
  for (const comment of data.comments ?? []) { const key = mainCategory(classifications.get(comment.id)); counts.set(key, (counts.get(key) ?? 0) + 1); }
  const categories = [
    ['criticism', 'Críticas à marca', '#ef5749'], ['praise', 'Elogios à marca', '#87c83f'],
    ['question', 'Dúvidas sobre procedimentos', '#4e88c7'], ['pricing', 'Preço e orçamento', '#a975cc'],
    ['booking', 'Compra e agendamento', '#20a393'], ['contact', 'Contato e localização', '#d4943b'],
    ['suggestion', 'Sugestões', '#c36199'], ['fear', 'Medos e receios', '#b48b51'],
    ['expectation', 'Ansiedade e expectativa', '#8074ca'], ['experience', 'Relatos de experiência', '#558b80'],
    ['joke', 'Humor e brincadeiras', '#d38667'], ['other', 'Outros comentários', '#9da296'],
    ['unclassified', 'Sem classificação conclusiva', '#c3c5bf'],
  ];
  return <section className="card audience-feedback"><h2>O que o público está dizendo</h2>
    <p className="section-description">Uma categoria principal por comentário. Clique nos segmentos ou na legenda para ler os comentários.</p>
    <CommentEvidence data={data} analysis={analysis} stacked rows={categories.map(([key, label, color]) => ({ key: `main:${key}`, label, color, count: counts.get(key) ?? 0 }))}/>
  </section>;
};
