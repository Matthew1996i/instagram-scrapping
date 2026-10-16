'use client';
import { Button, Popconfirm } from 'antd';
import type { ConnectedProfileDetails } from '@/services/connections/connections.types';
import { useAnalysisFilters } from '@/components/filters/use-analysis-filters';
import { AnalysisPeriodPicker } from '@/components/filters/analysis-period-picker';
import { PageHeaderFilters } from '@/components/layout/page-header-filters';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { canConnectAction } from '@/services/workspaces/workspaces.types';
import { useInstagramConnections } from '@/components/profiles/use-instagram-connections';
import { useConnectedInsights } from './use-connected-insights';
import { MetaPerformanceOverview } from './meta-performance-overview';
import { MetaInteractionsChart, MetaTrendCharts } from './meta-metric-charts';
import { MetaPublicationPerformance } from './meta-publication-performance';
import { MetaComments } from './meta-comments';
import { MetaStories } from './meta-stories';
import { MetaAudienceDemographics } from '@/components/demographics/meta-audience-demographics';
import './dashboard-density.css';
import './meta-profile-dashboard.css';

export function MetaProfileDashboard({ profile, loadingProfile = false }: { profile: ConnectedProfileDetails; loadingProfile?: boolean }) {
  const { range, setRange } = useAnalysisFilters(7), { context } = useWorkspace();
  const from = range[0].toISOString(), to = range[1].toISOString();
  const queries = useConnectedInsights(profile.username, from, to);
  const insightsQuery = queries.totals;
  const insights = insightsQuery.isError ? undefined : insightsQuery.data;
  const connections = useInstagramConnections();
  const canReconnect = canConnectAction(context?.workspace, 'update') && !!profile.connectionId;
  return <div className="dashboard-density profile-metrics meta-profile-dashboard">
    <PageHeaderFilters><div className="card brand-filters profile-filters"><div className="periodControls"><span id="analysis-period-label" className="filter-period-label">Período de análise</span>
      <AnalysisPeriodPicker value={range} onChange={setRange} labelledBy="analysis-period-label" />
    </div></div></PageHeaderFilters>
    {insights?.status === 'permission_required' && <section className="card meta-insights-access"><div><h3>Autorize os insights da sua conta</h3><p>Renove a conexão para acessar alcance, visualizações e interações do período.</p></div>
      {canReconnect && <Popconfirm title="Renovar a autorização desta conta?" description="O Instagram solicitará acesso aos insights da conta." okText="Reconectar" cancelText="Cancelar" onConfirm={() => connections.start(profile.connectionId)}>
        <Button loading={connections.connecting}>Reconectar Instagram</Button></Popconfirm>}
    </section>}
    <MetaPerformanceOverview insights={insights} loading={insightsQuery.isPending} error={insightsQuery.isError} />
    <div className="audience-business-dashboard"><div className="dashboard-overview"><MetaTrendCharts reachInsights={queries.reach.isError ? undefined : queries.reach.data} growthInsights={queries.growth.isError ? undefined : queries.growth.data} loadingReach={queries.reach.isPending} loadingGrowth={queries.growth.isPending || queries.growth.isFetching} reachError={queries.reach.isError} growthError={queries.growth.isError} followers={profile.followers} periodEnd={range[1].valueOf()} /><MetaInteractionsChart insights={insights} loading={insightsQuery.isPending} error={insightsQuery.isError} /></div></div>
    <MetaAudienceDemographics username={profile.username} />
    <MetaComments username={profile.username} from={from} to={to} reconnect={canReconnect ? () => { void connections.start(profile.connectionId); } : undefined} reconnecting={connections.connecting} />
    <MetaStories username={profile.username} from={from} to={to} />
    <MetaPublicationPerformance loading={loadingProfile} profile={profile} from={range[0].valueOf()} to={range[1].valueOf()} />
  </div>;
}
