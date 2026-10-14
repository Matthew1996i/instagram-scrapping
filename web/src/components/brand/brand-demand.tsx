import { CommentEvidence } from '@/components/audience/comment-evidence';
import type { BrandAudience } from '@/services/brand/brand.types';
import { number } from '@/shared/format';

type DemandRow = { key: string; label: string; count: number | undefined };

export const BrandDemand = ({ data }: { data: BrandAudience }) => {
  const analysis = data.analysis, complete = analysis?.status === 'completed';
  const groups: Array<{ title: string; description: string; rows: DemandRow[] }> = [
    { title: 'Intenção de contato e contratação', description: 'O que o público procura para dar o próximo passo.', rows: [
      { key: 'pricing', label: 'Preço e orçamento', count: complete ? analysis.signals.pricing : undefined },
      { key: 'booking', label: 'Agendamento', count: complete ? analysis.signals.booking : undefined },
      { key: 'contact', label: 'Contato e localização', count: complete ? analysis.signals.contact : undefined },
      { key: 'payment', label: 'Pagamento e condições', count: complete ? analysis.topics?.payment : undefined },
    ] },
    { title: 'Assuntos que geram dúvidas', description: 'Temas para orientar seu conteúdo e atendimento.', rows: [
      { key: 'services', label: 'Serviços e procedimentos', count: complete ? analysis.topics?.services : undefined },
      { key: 'suitability', label: 'Indicação e avaliação', count: complete ? analysis.topics?.suitability : undefined },
      { key: 'care', label: 'Recuperação e cuidados', count: complete ? analysis.topics?.care : undefined },
      { key: 'results', label: 'Resultados e segurança', count: complete ? analysis.topics?.results : undefined },
    ] },
  ];
  return <div className="brand-two-columns">{groups.map(group => {
    const max = Math.max(1, ...group.rows.map(row => row.count ?? 0));
    return <section className="card brand-demand" key={group.title}><h2>{group.title}</h2><p className="section-description">{group.description}</p>
      <div className="brand-table-heading"><span>Assunto</span><span>Comentários</span></div>
      <CommentEvidence data={data} analysis={analysis} rows={group.rows}/> 
      <p className="audience-note">Um comentário pode mencionar mais de um assunto.</p>
    </section>;
  })}</div>;
};
