'use client';
import { useMemo, useState } from 'react';
import { MetricLoadingShape } from '@/components/charts/metric-loading-shape';
import { ExpandableCard } from '@/components/charts/expandable-card';
import { Segmented, Select } from 'antd';
import { useAppQuery } from '@/core/query/use-app-query';
import { useOperationError } from '@/components/layout/use-operation-error';
import { fetchConnectedDemographics } from '@/services/connections/connections.client';
import { resolveBrazilCity } from '@/shared/geography/resolve-brazil-city';
import geography from '@/shared/geography/brazil-states.json';
import { DemographicInfo } from './demographic-info';
import { BrazilAudienceMap } from './brazil-audience-map';
import { DemographicBreakdown, DemographicRanking } from './demographic-breakdown';
import './meta-audience-demographics.css';
const countryNames = new Intl.DisplayNames(['pt-BR'], { type: 'region' });
const genderNames: Record<string, string> = { F: 'Feminino', M: 'Masculino', U: 'Não informado', UNKNOWN: 'Não informado' };
export function MetaAudienceDemographics({ username }: { username: string }) {
  const [audience, setAudience] = useState<'engaged' | 'followers'>('engaged');
  const [timeframe, setTimeframe] = useState<'this_week' | 'this_month'>('this_week');
  const query = useAppQuery('profiles', ['demographics', username, audience, timeframe], () => fetchConnectedDemographics(username, audience, timeframe), {
    staleTime: 0, retry: 3, retryDelay: (attempt: number) => (attempt + 1) * 1000, refetchOnMount: 'always', refetchOnWindowFocus: true,
  });
  useOperationError(query.error?.message);
  const data = query.isError ? undefined : query.data;
  const cities = useMemo(() => (data?.segments.city || []).map(row => ({ ...row, location: resolveBrazilCity(row.label) })), [data]);
  const counts = useMemo(() => { const result = new Map<string, number>();
    for (const row of cities) if (row.location) result.set(row.location.state, (result.get(row.location.state) || 0) + row.value);
    return result;
  }, [cities]);
  const states = geography.states.filter(state => counts.has(state.code)).map(state => ({ label: `${state.name} (${state.code})`, value: counts.get(state.code)! })).sort((left, right) => right.value - left.value);
  const about = <DemographicInfo label="Sobre os dados demográficos">Instagram: recortes de 7 ou 30 dias, até 45 segmentos e possível atraso de 48 horas.</DemographicInfo>;
  const controls = <div className="demographic-controls"><Segmented value={audience} onChange={value => { setAudience(value === 'followers' ? 'followers' : 'engaged');  }} options={[{ label: 'Público engajado', value: 'engaged' }, { label: 'Seguidores', value: 'followers' }]} />
    <Select aria-label="Período dos dados demográficos" value={timeframe} onChange={value => { setTimeframe(value);  }} options={[{ value: 'this_week', label: 'Últimos 7 dias' }, { value: 'this_month', label: 'Últimos 30 dias' }]} /></div>;
  const heading = <><h3 className="demographic-title">Quem é o seu público {about}</h3>{controls}</>;
  return <ExpandableCard title="Quem é o seu público" className="meta-demographics" modalTitle={<div className="demographic-modal-heading">{heading}</div>}>
    <div className="demographic-heading">{heading}</div>
    <>
      {!query.isPending && data?.status !== 'available' && <div className="card demographic-empty">{query.isError ? 'Não foi possível consultar os dados.' : data?.status === 'permission_required' ? 'Renove a autorização de insights.' : 'Demografia indisponível neste período.'}<DemographicInfo label="Por que os dados estão indisponíveis?">O público engajado exige pelo menos 100 engajamentos no período; os seguidores exigem uma conta com pelo menos 100 seguidores. Mesmo acima desses limites, a Meta pode não disponibilizar o detalhamento.</DemographicInfo></div>}
      <div className="demographic-grid"><ExpandableCard expandable={false} title="Distribuição no Brasil"><h3 className="demographic-title">Distribuição no Brasil <DemographicInfo label="Sobre o mapa do Brasil">Estados calculados pelo agrupamento das cidades identificadas no cadastro do IBGE. Não representam o total de toda a UF. Cinza indica ausência de dados. Clique no mapa para explorar estados, regiões e municípios. As divisões são do IBGE; os valores são os dados disponibilizados pela Meta.</DemographicInfo></h3><div className="demographic-map-body">{query.isPending ? <MetricLoadingShape variant="map" /> : <BrazilAudienceMap counts={counts} cities={cities} />}</div></ExpandableCard>
        <DemographicBreakdown loading={query.isPending} title="Faixa etária" rows={data?.segments.age || []} />
        <DemographicBreakdown loading={query.isPending} variant="pie" title="Gênero" colors={{ Feminino: 'var(--positive)', Masculino: 'var(--accent)', 'Não informado': 'var(--text-secondary)' }} rows={(data?.segments.gender || []).map(row => ({ ...row, label: genderNames[row.label] || row.label }))} />
        <DemographicRanking loading={query.isPending} title="Países" rows={(data?.segments.country || []).map(row => ({ ...row, label: /^[A-Z]{2}$/.test(row.label) ? countryNames.of(row.label) || row.label : row.label }))} />
        <DemographicRanking loading={query.isPending} title="Cidades" rows={cities} />
        <DemographicRanking loading={query.isPending} title="Estados" rows={states} /></div>
    </>
  </ExpandableCard>;
}
