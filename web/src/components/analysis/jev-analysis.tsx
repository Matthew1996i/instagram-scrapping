'use client';

import { useEffect, useState } from 'react';
import type { Analysis } from '@/services/profiles/profiles.types';
import { date } from '@/shared/format';

const labels: Record<string, string> = {
  niche: 'Nicho principal', subniche: 'Especialidade', accountType: 'Tipo de perfil',
  audience: 'Público atendido', language: 'Idioma', geographicFocus: 'Alcance geográfico',
  primaryGoal: 'Objetivo do conteúdo', tone: 'Tom de voz', callToAction: 'Chamada para ação',
  commercialIntent: 'Intenção comercial', educationalValue: 'Valor educativo',
  evidenceQuality: 'Qualidade das evidências', collaborationFit: 'Potencial de colaboração',
  explainsProcess: 'Explica processos', showsResults: 'Mostra resultados',
  usesTestimonials: 'Usa depoimentos', mentionsCredentials: 'Mostra credenciais',
  discussesRisk: 'Discute riscos', requestsEngagement: 'Pede interação',
  offersAppointments: 'Oferece agendamentos',
};
const choices: Record<string, string> = {
  health: 'Saúde', beauty: 'Beleza e estética', fitness: 'Atividade física', food: 'Gastronomia',
  travel: 'Viagens', business: 'Negócios', education: 'Educação', technology: 'Tecnologia',
  entertainment: 'Entretenimento', fashion: 'Moda', lifestyle: 'Estilo de vida', news: 'Notícias',
  surgery: 'Cirurgia', dermatology: 'Dermatologia', dentistry: 'Odontologia',
  nonSurgicalAesthetics: 'Estética não cirúrgica', preventiveHealth: 'Saúde preventiva',
  nutrition: 'Nutrição', strengthTraining: 'Musculação', marketing: 'Marketing',
  entrepreneurship: 'Empreendedorismo', software: 'Software', fashionStyle: 'Estilo e moda',
  travelTips: 'Dicas de viagem', foodRecipes: 'Receitas', generalEducation: 'Educação geral',
  individualProfessional: 'Profissional autônomo', clinic: 'Clínica', company: 'Empresa',
  creator: 'Criador de conteúdo', newsOutlet: 'Veículo de notícias', community: 'Comunidade',
  patients: 'Pacientes', consumers: 'Consumidores', professionals: 'Profissionais',
  businesses: 'Empresas', local: 'Público local', creators: 'Criadores de conteúdo',
  ptBR: 'Português brasileiro', ptPT: 'Português europeu', en: 'Inglês', es: 'Espanhol',
  regional: 'Regional', national: 'Nacional', international: 'Internacional',
  educate: 'Educar', generateLeads: 'Gerar contatos', sell: 'Vender',
  showcaseResults: 'Mostrar resultados', entertain: 'Entreter', inform: 'Informar',
  educational: 'Educativo', promotional: 'Promocional', personal: 'Pessoal', clinical: 'Técnico',
  inspirational: 'Inspirador', humorous: 'Bem-humorado',
  book: 'Agendar consulta', message: 'Enviar mensagem', comment: 'Comentar',
  share: 'Compartilhar ou salvar', follow: 'Seguir', visitLink: 'Visitar site', buy: 'Comprar',
  none: 'Nenhuma', mixed: 'Misto', unclear: 'Não determinado', other: 'Outro',
};
const scoreLevels: Record<string, string[]> = {
  commercialIntent: ['Sem promoção', 'Promoção ocasional', 'Educação e promoção', 'Principalmente promocional'],
  educationalValue: ['Sem explicação', 'Conselhos genéricos', 'Explicação útil', 'Explicação detalhada'],
  evidenceQuality: ['Evidência mínima', 'Evidência limitada', 'Várias publicações', 'Amostra ampla e consistente'],
  collaborationFit: ['Evidência insuficiente', 'Baixa afinidade', 'Afinidade moderada', 'Alta afinidade'],
};

const AnswerValue = ({ answer, field }: { answer: NonNullable<Analysis['answers']>[string]; field: string }) => {
  if (answer.type === 'choice') return <strong>{choices[answer.choice || ''] || answer.choice || 'Não determinado'}</strong>;
  if (answer.type === 'score' && answer.score != null) {
    const maximum = Math.max(0, (scoreLevels[field]?.length || Object.keys(answer.legend || {}).length) - 1);
    const level = Math.min(maximum, Math.max(0, Math.round(answer.score)));
    return <><strong>{answer.score.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} / {maximum}</strong>
      {scoreLevels[field]?.[level] && <span>{scoreLevels[field][level]}</span>}</>;
  }
  if (answer.type === 'noul' && answer.noul != null)
    return <><strong>{Math.round(answer.noul * 100)}%</strong><span>Probabilidade de presença</span></>;
  return <strong>Não determinado</strong>;
};

export const JevAnalysis = ({ analysis, username }: { analysis: Analysis | null; username: string }) => {
  const [currentAnalysis, setCurrentAnalysis] = useState(analysis);
  const [jobId, setJobId] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState('');
  const endpoint = `/api/profiles/${encodeURIComponent(username)}/analysis`;
  useEffect(() => { setCurrentAnalysis(analysis); }, [analysis]);
  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    let timer: number;
    const poll = async () => {
      try {
        const response = await fetch(`${endpoint}?job=${encodeURIComponent(jobId)}`, {
          signal: controller.signal, cache: 'no-store',
        });
        if (!response.ok) throw new Error('Não foi possível consultar a análise.');
        const result = await response.json() as { analysis: Analysis | null; state: string | null };
        if (result.state === 'completed') {
          setCurrentAnalysis(result.analysis);
          setJobId(null);
          setUpdating(false);
        } else if (result.state === 'failed') {
          setError('A análise não foi concluída. Tente novamente.');
          setJobId(null);
          setUpdating(false);
        } else timer = window.setTimeout(poll, 2000);
      } catch {
        if (controller.signal.aborted) return;
        setError('Não foi possível consultar a análise. Tente novamente.');
        setJobId(null);
        setUpdating(false);
      }
    };
    timer = window.setTimeout(poll, 1000);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [endpoint, jobId]);
  const refresh = async () => {
    setUpdating(true);
    setError('');
    try {
      const response = await fetch(endpoint, { method: 'POST' });
      if (!response.ok) throw new Error('Não foi possível iniciar a análise.');
      const job = await response.json() as { id: string };
      setJobId(job.id);
    } catch {
      setError('Não foi possível iniciar a análise. Tente novamente.');
      setUpdating(false);
    }
  };
  const shown = ['niche', 'subniche', 'accountType', 'audience', 'language', 'geographicFocus',
    'primaryGoal', 'tone', 'callToAction'];
  const entries = shown.flatMap(key => currentAnalysis?.answers?.[key] ? [[key, currentAnalysis.answers[key]] as const] : []);
  return <section className="section analysisSection"><div className="sectionHead"><h2>Sobre o perfil</h2>
    </div>
    <div className="card analysis">{entries.length > 0 ? <div className="analysisGrid">{entries.map(([key, answer]) =>
      <div key={key}><small>{labels[key] || key}</small><AnswerValue answer={answer} field={key} /></div>)}</div>
      : <p className="empty">Análise do perfil em andamento.</p>}
      {currentAnalysis?.analyzedAt && <small className="analysisDate">Atualizado em {date(currentAnalysis.analyzedAt)}</small>}
      <div className="analysisAction"><button type="button" className="secondary" onClick={refresh} disabled={updating}>
        {updating ? 'Atualizando…' : 'Atualizar análise'}</button>
        {error && <small role="alert">{error}</small>}</div></div></section>;
};
