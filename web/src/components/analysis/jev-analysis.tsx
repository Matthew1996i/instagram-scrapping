'use client';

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
  const shown = ['niche', 'subniche', 'accountType', 'audience', 'language', 'geographicFocus',
    'primaryGoal', 'tone', 'callToAction'];
  const entries = shown.flatMap(key => analysis?.answers?.[key] ? [[key, analysis.answers[key]] as const] : []);
  return <section className="section analysisSection"><div className="sectionHead"><h2>Sobre o perfil</h2>
    </div>
    <div className="card analysis">{entries.length > 0 ? <div className="analysisGrid">{entries.map(([key, answer]) =>
      <div key={key}><small>{labels[key] || key}</small><AnswerValue answer={answer} field={key} /></div>)}</div>
      : <p className="empty">Análise do perfil em andamento.</p>}
      {analysis?.analyzedAt && <small className="analysisDate">Atualizado em {date(analysis.analyzedAt)}</small>}
    </div></section>;
};
