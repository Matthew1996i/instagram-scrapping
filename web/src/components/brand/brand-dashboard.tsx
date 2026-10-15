'use client';
import { ErrorState } from '@/components/feedback/error-state';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { canBrandAction } from '@/services/workspaces/workspaces.types';
import { useOperationError } from '@/components/layout/use-operation-error';
import { useState } from 'react';
import { analysisDateFormat, previousAnalysisRange } from '@/shared/analysis-range';
import { App, ConfigProvider } from 'antd';
import { useAppMutation, useAppQuery } from '@/core/query/use-app-query';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/core/query/query-client';
import { useQueryScope } from '@/core/query/query-provider';
import { readProfiles } from '@/services/profiles/profiles.actions';
import { useRouter } from 'next/navigation';
import ptBR from 'antd/locale/pt_BR';
import type { Registration } from '@/services/profiles/profiles.types';
import type { AttentionKind, Brand, BrandConfiguration } from '@/services/brand/brand.types';
import { AudienceFeedback } from '@/components/audience/comment-evidence';
import { CommentsChart } from '@/components/metrics/comments-chart';
import { BrandFirstAnalysis } from './brand-first-analysis';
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
import { readCurrentBrand, readBrandConfigurations, activateConfiguration } from '@/services/brand/brand.actions';
import { PageHeaderFilters } from '@/components/layout/page-header-filters';
import '@/components/metrics/dashboard-density.css';
export const BrandDashboard = ({ initialBrand, initialConfigurations, profiles: initialProfiles, source, initialSetupError }: {
  initialBrand: Brand | null; initialConfigurations: BrandConfiguration[]; profiles: Registration[]; source: string; initialSetupError?: string }) => {
  const { context } = useWorkspace();
  const canConfigure = (['create', 'update', 'select', 'delete'] as const).some(action => canBrandAction(context?.workspace, action));
  const brandQuery = useAppQuery('brand', ['current'], readCurrentBrand, { initialData: initialBrand });
  const configurationsQuery = useAppQuery('brand', ['configurations'], readBrandConfigurations, { initialData: initialConfigurations });
  const profilesQuery = useAppQuery('profiles', ['list'], readProfiles, { initialData: initialProfiles });
  const brand = brandQuery.data ?? null, configurations = configurationsQuery.data ?? [], profiles = profilesQuery.data ?? [];
  const selectionMutation = useAppMutation('brand', activateConfiguration), selecting = selectionMutation.isPending;
  const queryClient = useQueryClient(), queryScope = useQueryScope();
  const router = useRouter(), { message } = App.useApp();
  const { range, setRange, setUnit } = useAnalysisFilters(7);
  const unit = '';
  const [attention, setAttention] = useState<AttentionKind | null>(null);
  const [initialError, setInitialError] = useState(initialSetupError);
  const setupError = brandQuery.error?.message || configurationsQuery.error?.message || profilesQuery.error?.message || initialError;
  useOperationError(setupError);
  const reloadSetup = () => {
    setInitialError(undefined);
    void Promise.all([brandQuery.refetch(), configurationsQuery.refetch(), profilesQuery.refetch()]);
  };
  const handles = Object.fromEntries(profiles.map(profile => [profile.username, profile.instagram_username || profile.username]));
  const previous = previousAnalysisRange(range[0], range[1]);
  const { data, error } = useBrandData(brand, range, unit, source);
  const selectedId = brand?.configurationId || (brand ? `${context?.workspace.id}:legacy` : undefined);
  const controls = <BrandFilters range={range} configurations={configurations} selectedId={selectedId} selecting={selecting}
    onRange={value => { setRange(value); setAttention(null); reloadSetup(); }}
    onSelect={canBrandAction(context?.workspace, 'select') ? id => { void selectionMutation.mutateAsync(id).then(() => {
      setUnit(''); setAttention(null);
    }).catch(error => message.error(error instanceof Error ? error.message : 'Não foi possível alternar o perfil de análise.')); } : undefined} />;
  return <ConfigProvider locale={ptBR} theme={{ token: { colorBorder: '#ececea', borderRadius: 8 } }}>
    <div className={`brand-dashboard dashboard-density${!brand || error ? ' brand-dashboard-result' : ''}`}>
      <PageHeaderFilters>{controls}</PageHeaderFilters>
      {setupError ? <ErrorState title="Não conseguimos carregar sua marca" caption={setupError} onRetry={reloadSetup} />
      : !brand ? <BrandFirstAnalysis profiles={profiles} canCreate={canBrandAction(context?.workspace, 'create')}
        onSave={value => { queryClient.setQueryData(queryKeys.resource(queryScope, 'brand', ['current']), value); setUnit(''); setAttention(null); }} onManage={canConfigure ? () => router.push('/brand/configurations') : undefined} /> : <>
        {error ? <ErrorState title="Não conseguimos carregar este período" caption={error} onRetry={() => window.location.reload()} /> : !data ? <BrandSkeleton /> : <div className="brand-content">
          <div className="brand-section-heading"><h2>Resumo do período</h2><p className="brand-comparison-note">Comparado a {previous[0].format(analysisDateFormat)} – {previous[1].format(analysisDateFormat)}{!data.previous && ' · comparação indisponível'}</p></div>
          <div className="dashboard-overview"><div className="dashboard-summary-column"><BrandSummary data={data} /></div><CommentsChart previousTotal={data.previous?.comments.length} comments={data.current.comments} analysis={data.current.analysis} range={range} /><BrandPerception data={data.current} /></div>
          <BrandAttention data={data.current} onSelect={setAttention} />
          <BrandDemand data={data.current} />
          <div className="dashboard-context-grid"><AudienceFeedback data={data.current} /><CommentWordCloud comments={data.current.comments} height={220} /></div>
          <PublicationPerformanceList brand configurationId={brand.configurationId} unit={unit} scope={brand.usernames.join(',')} from={range[0].toISOString()} to={range[1].toISOString()} />
          {attention && <BrandEvidenceModal handles={handles} data={data.current} kind={attention} onClose={() => setAttention(null)} />}
        </div>}
      </>}
    </div>
  </ConfigProvider>;
};
