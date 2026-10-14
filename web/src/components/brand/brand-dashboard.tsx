'use client';
import { ErrorState } from '@/components/feedback/error-state';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { useOperationError } from '@/components/layout/use-operation-error';
import { useState } from 'react';
import { analysisDateFormat, previousAnalysisRange } from '@/shared/analysis-range';
import { Button, ConfigProvider, Result } from 'antd';
import ptBR from 'antd/locale/pt_BR';
import type { Registration } from '@/services/profiles/profiles.types';
import type { AttentionKind, Brand } from '@/services/brand/brand.types';
import { AudienceFeedback } from '@/components/audience/comment-evidence';
import { CommentsChart } from '@/components/metrics/comments-chart';
import { BrandConfiguration } from './brand-configuration';
import { BrandSummary } from './brand-summary';
import { BrandAttention } from './brand-attention';
import { BrandPerception } from './brand-perception';
import { BrandEvidenceModal } from './brand-evidence-modal';
import { CommentWordCloud } from '@/components/metrics/comment-word-cloud';
import { PublicationPerformanceList } from '@/components/metrics/publication-performance';
import { BrandDemand } from './brand-demand';
import { BrandSkeleton } from './brand-skeleton';
import { useBrandData } from './use-brand-data';
import { BrandFilters } from './brand-filters';
import { useAnalysisFilters } from '@/components/filters/use-analysis-filters';
import { readBrandSetup } from '@/services/brand/brand.actions';
import { PageHeaderFilters } from '@/components/layout/page-header-filters';
import '@/components/metrics/dashboard-density.css';
export const BrandDashboard = ({ initialBrand, profiles: initialProfiles, source, initialSetupError }: {
  initialBrand: Brand | null; profiles: Registration[]; source: string; initialSetupError?: string }) => {
  const { context } = useWorkspace();
  const canConfigure = context?.workspace.grants.some(g => g.permissions.includes('brand:manage') && g.profiles === null);
  const [brand, setBrand] = useState(initialBrand), [configure, setConfigure] = useState(false);
  const { range, setRange, unit, setUnit } = useAnalysisFilters(7);
  const [attention, setAttention] = useState<AttentionKind | null>(null);
  const [profiles, setProfiles] = useState(initialProfiles), [setupError, setSetupError] = useState(initialSetupError);
  useOperationError(setupError);
  const reloadSetup = () => {
    if (!setupError) return;
    void readBrandSetup().then(value => { setBrand(value.brand); setProfiles(value.profiles); setSetupError(undefined); })
      .catch(() => setSetupError('Não foi possível carregar sua marca. Altere o período para consultar novamente.'));
  };
  const handles = Object.fromEntries(profiles.map(profile => [profile.username, profile.instagram_username || profile.username]));
  const previous = previousAnalysisRange(range[0], range[1]);
  const { data, error } = useBrandData(brand, range, unit, source);
  const controls = <BrandFilters handles={handles} range={range} unit={unit} usernames={brand?.usernames ?? []}
    onRange={value => { setRange(value); setAttention(null); reloadSetup(); }}
    onUnit={value => { setUnit(value); setAttention(null); reloadSetup(); }}
    onManage={canConfigure && profiles.length ? () => setConfigure(true) : undefined} />;
  return <ConfigProvider locale={ptBR} theme={{ token: { colorBorder: '#ececea', borderRadius: 8 } }}>
    <div className={`brand-dashboard dashboard-density${!brand || error ? ' brand-dashboard-result' : ''}`}>
      <PageHeaderFilters>{controls}</PageHeaderFilters>
      {setupError ? <ErrorState title="Não conseguimos carregar sua marca" caption={setupError} onRetry={reloadSetup} />
      : !brand ? <section className="card brand-result-card"><Result status="info" title="Quais perfis representam sua marca?"
        subTitle={profiles.length ? 'Escolha os perfis da clínica e das unidades para acompanhar sua marca.' : 'Cadastre um perfil para começar.'}
        extra={canConfigure && profiles.length ? <Button type="primary" onClick={() => setConfigure(true)}>Escolher perfis</Button> : undefined} /></section> : <>
        {error ? <ErrorState title="Não conseguimos carregar este período" caption={error} onRetry={() => window.location.reload()} /> : !data ? <BrandSkeleton /> : <div className="brand-content">
          <div className="brand-section-heading"><h2>Resumo do período</h2><p className="brand-comparison-note">Comparado a {previous[0].format(analysisDateFormat)} – {previous[1].format(analysisDateFormat)}{!data.previous && ' · comparação indisponível'}</p></div>
          <div className="dashboard-overview"><div className="dashboard-summary-column"><BrandSummary data={data} /></div><CommentsChart comments={data.current.comments} analysis={data.current.analysis} range={range} /><BrandPerception data={data.current} /></div>
          <BrandAttention data={data.current} onSelect={setAttention} />
          <BrandDemand data={data.current} />
          <div className="dashboard-context-grid"><AudienceFeedback data={data.current} /><CommentWordCloud comments={data.current.comments} height={220} /></div>
          <PublicationPerformanceList brand unit={unit} scope={brand.usernames.join(',')} from={range[0].toISOString()} to={range[1].toISOString()} />
          {attention && <BrandEvidenceModal handles={handles} data={data.current} kind={attention} onClose={() => setAttention(null)} />}
        </div>}
      </>}
      {configure && <BrandConfiguration brand={brand} profiles={profiles} onClose={() => setConfigure(false)} onSave={value => { setBrand(value); setUnit(''); setAttention(null); setConfigure(false); }} />}
    </div>
  </ConfigProvider>;
};
