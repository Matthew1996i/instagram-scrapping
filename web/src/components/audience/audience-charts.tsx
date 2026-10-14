'use client';

import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ProfileAudience, PeriodAnalysis } from '@/services/profiles/profiles.types';
import { CommentEvidence } from './comment-evidence';
import { number } from '@/shared/format';
import { weekdayNames } from './audience-heatmap';

export const AudienceCharts = ({ data, analysis }: { data: ProfileAudience; analysis: PeriodAnalysis | null }) => {
  const days = weekdayNames.map((name, index) => ({ name: name.slice(0, 3), count: data.heatmap.filter(cell => cell.day === index + 1).reduce((sum, cell) => sum + cell.count, 0) }));
  const maximum = Math.max(...days.map(day => day.count));
  const contextual = analysis?.status === 'completed' ? analysis.signals : null;
  const signals = [{ key: 'pricing', label: 'Preço e orçamento', count: contextual?.pricing },
    { key: 'booking', label: 'Compra e agendamento', count: contextual?.booking }, { key: 'contact', label: 'Contato e localização', count: contextual?.contact },
    { key: 'services', label: 'Serviços e procedimentos', count: analysis?.topics?.services }, { key: 'suitability', label: 'Indicação e avaliação', count: analysis?.topics?.suitability },
    { key: 'care', label: 'Recuperação e cuidados', count: analysis?.topics?.care }, { key: 'results', label: 'Resultados e segurança', count: analysis?.topics?.results },
    { key: 'payment', label: 'Pagamento e condições', count: analysis?.topics?.payment }];
  const maxSignal = Math.max(1, ...signals.map(signal => signal.count ?? 0));
  const response = data.questions.responseMinutes;
  const responseCoverage = data.questions.comments ? data.questions.answeredComments / data.questions.comments * 100 : 0;
  return <div className="audience-detail-grid">
    <section className="card"><h2>Dias com maior participação</h2><p className="section-description">Comentários recebidos no período</p>
      <div className="audience-bar-chart" role="img" aria-label={days.map(day => `${day.name}: ${day.count}`).join(', ')}>
        <ResponsiveContainer width="100%" height="100%"><BarChart data={days} margin={{ top: 16, left: -24, right: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#ececea" />
          <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#72736e' }} />
          <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#72736e' }} />
          <Tooltip cursor={{ fill: '#f5f5f2' }} formatter={value => [number(Number(value)), 'Comentários']} wrapperStyle={{ zIndex: 10 }} contentStyle={{ border: '1px solid #ececea', borderRadius: 8, fontSize: 11 }} />
          <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false}>
            {days.map(day => <Cell key={day.name} fill={day.count && day.count === maximum ? 'var(--accent)' : 'var(--border-strong)'} />)}
          </Bar>
        </BarChart></ResponsiveContainer>
      </div>
    </section>
    <section className="card audience-demand"><h2>Sinais de demanda</h2><p className="section-description">Pedidos e dúvidas identificados nos comentários</p>
      <CommentEvidence data={data} analysis={analysis} rows={signals}/> 
    </section>
    <section className="card audience-response"><h2>Atendimento nos comentários</h2><p className="section-description">Respostas públicas do próprio perfil</p>
      <div className="response-metrics"><div><span>Respostas do perfil</span><strong>{number(data.questions.replies)}</strong>
        <small>{number(data.questions.answeredComments)} de {number(data.questions.comments)} comentários respondidos</small>
        <div className="coverage-track response-coverage" role="progressbar" aria-label="Comentários respondidos" aria-valuenow={responseCoverage} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${responseCoverage}%` }} /></div></div>
        <div><span>Tempo médio da primeira resposta</span><strong>{response === null ? '—' : response < 60 ? `${Math.round(response)} min` : `${(response / 60).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} h`}</strong></div></div>
      <p className="audience-note">Inclui respostas consecutivas. O tempo considera a primeira resposta a cada comentário, dentro do período.</p>
    </section>
  </div>;
};
