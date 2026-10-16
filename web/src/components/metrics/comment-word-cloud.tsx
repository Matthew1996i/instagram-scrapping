'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from 'antd';
import { ExternalLink } from 'lucide-react';
import { date } from '@/shared/format';
import type { CellComments } from '@/services/profiles/profiles.types';
import { wordFrequency, containsWord, wordKey } from '@/shared/word-frequency';
const colors = ['#16803c', '#2563eb', '#dc2626', '#9333ea', '#b77908', '#08918c', '#db2777', '#c65a12', '#4f46e5', '#598c13', '#007da3', '#aa2581'];
export const CommentWordCloud = ({ comments, height = 420 }: { comments: CellComments['items']; height?: number }) => {
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(30);
  const matching = useMemo(() => selected ? comments.filter(comment => containsWord(comment.text, selected)) : [], [comments, selected]);
  useEffect(() => { setSelected(null); setVisibleCount(30); }, [comments]);
  const select = (word: string) => { setVisibleCount(30); setSelected(word); };
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const words = useMemo(() => wordFrequency(comments), [comments]);
  const [layout, setLayout] = useState<Array<{ word: string; count: number; x: number; y: number; size: number }>>([]);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(entries => setWidth(Math.max(240, entries[0].contentRect.width)));
    observer.observe(container.current); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const context = document.createElement('canvas').getContext('2d'); if (!context) return;
    const placed: Array<{ left: number; top: number; right: number; bottom: number }> = [];
    const output: typeof layout = [];
    for (const word of words) {
      const maximum = words[0]?.count || 1;
      const size = maximum === 1 ? 13 : 13 + Math.min(49.4, height * .12) * ((word.count - 1) / (maximum - 1));
      context.font = `500 ${size}px sans-serif`;
      const w = context.measureText(word.word).width + 12, h = size + 10;
      for (let step = 0; step < 1800; step++) {
        const angle = step * .22, radius = step * .18;
        const x = width / 2 + Math.cos(angle) * radius * 1.7, y = height / 2 + Math.sin(angle) * radius;
        const box = { left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 };
        if (box.left < 8 || box.right > width - 8 || box.top < 8 || box.bottom > height - 8 || placed.some(other => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) continue;
        placed.push(box); output.push({ ...word, x, y, size }); break;
      }
    }
    setLayout(output);
  }, [words, width, height]);
  return <section className="card word-cloud-card">
    <h2>Palavras mais usadas</h2>
    <p className="section-description">Nos comentários do período selecionado · tamanho proporcional à frequência</p>
    <div ref={container}>
      {words.length ? <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height }} role="group" aria-label="Nuvem de palavras dos comentários">
        {layout.map(word => <text className="cloud-word" style={{ opacity: hovered === word.word ? 0 : hovered ? .22 : 1, transform: `translate(${word.x}px, ${word.y}px) scale(1)` }} onMouseEnter={() => setHovered(word.word)} onMouseLeave={() => setHovered(null)} onFocus={() => setHovered(word.word)} onBlur={() => setHovered(null)} role="button" tabIndex={0} aria-label={`${word.word}: ${word.count} ocorrências. Ver comentários`} onClick={() => select(word.word)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(word.word); } }} key={word.word} x={0} y={0} textAnchor="middle" dominantBaseline="central" fontFamily="sans-serif" fontWeight={500} fontSize={word.size} fill={colors[words.findIndex(item => item.word === word.word) % colors.length]}><title>{word.word}: {word.count} ocorrências</title>{word.word}</text>)}
        {layout.filter(word => word.word === hovered).map(word => <g key={`highlight-${word.word}`} transform={`translate(${word.x}, ${word.y})`} pointerEvents="none" aria-hidden="true"><text className="cloud-word-highlight" x={0} y={0} textAnchor="middle" dominantBaseline="central" fontFamily="sans-serif" fontWeight={500} fontSize={word.size} fill={colors[words.findIndex(item => item.word === word.word) % colors.length]}>{word.word}</text></g>)}
      </svg> : <p className="empty">Nenhuma palavra disponível nos comentários deste período.</p>}
    </div>
    <Modal destroyOnHidden open={selected !== null} onCancel={() => setSelected(null)} footer={null} centered width={720} className="word-comments-modal"
      title={<div className="word-modal-heading"><span>Comentários com <strong>“{selected}”</strong></span><small>{matching.length} comentários no período selecionado</small></div>}>
      <div key={selected ?? 'closed'} className="comments-panel-list" onScroll={event => { const list = event.currentTarget; if (list.scrollHeight - list.scrollTop - list.clientHeight < 160 && visibleCount < matching.length) setVisibleCount(count => Math.min(matching.length, count + 30)); }} style={{ maxHeight: '65vh', overflowY: 'auto' }}>
        {matching.slice(0, visibleCount).map(comment => <article className="word-comment" key={comment.id}>
          <header><span className="word-comment-avatar" aria-hidden="true">{comment.username.slice(0, 1).toUpperCase()}</span><div><strong>{comment.username ? `@${comment.username}` : 'Não informado'}</strong><time>{date(comment.createdAt)}</time></div>
            {comment.shortcode && <a href={`https://www.instagram.com/p/${encodeURIComponent(comment.shortcode)}/`} target="_blank" rel="noopener noreferrer" aria-label="Abrir publicação no Instagram" title="Abrir publicação no Instagram"><ExternalLink size={15}/></a>}
          </header>
          <p>{comment.text.split(/(\p{L}+)/gu).map((part, index) => wordKey(part) === wordKey(selected ?? '') ? <mark key={index}>{part}</mark> : part)}</p>
        </article>)}
        {visibleCount < matching.length && <p role="status" style={{ textAlign: 'center', color: 'var(--text-secondary)', fontSize: 11 }}>Role para ver mais comentários</p>}
      </div>
    </Modal>
  </section>;
};
