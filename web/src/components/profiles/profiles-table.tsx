'use client';

import { DataTable } from '@/components/table/data-table';
import { TableEmptyState } from '@/components/feedback/table-empty-state';
import { TableToolbar } from '@/components/layout/table-toolbar';
import { usePermission } from '@/components/layout/workspace-provider';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Button, Modal } from 'antd';
import { Plus } from 'lucide-react';
import type { ColumnsType } from 'antd/es/table';
import type { ConnectionsResult } from '@/services/connections/connections.types';
import type { Registration } from '@/services/profiles/profiles.types';
import { date, number } from '@/shared/format';
import { apiAssetUrl } from '@/shared/image-url';
import { AddProfileForm } from './add-profile-form';
import { DeleteProfileButton } from './delete-profile-button';
import { ProfileAvatar } from './profile-avatar';
import { VerifiedBadge } from './verified-badge';
import { analysisChoices } from '@/services/profiles/analysis-choices';
import { useAppQuery } from '@/core/query/use-app-query';
import { readProfiles } from '@/services/profiles/profiles.actions';
import { MonitoringAuthorization } from './monitoring-authorization';
import { useMonitoringStatus } from './use-monitoring-status';
import { useMonitoringRefresh } from './use-monitoring-refresh';
import { useOperationError } from '@/components/layout/use-operation-error';

export function ProfilesTable({ profiles: initialProfiles, connections, readOnly = false }: { profiles: Registration[]; connections?: ConnectionsResult; readOnly?: boolean }) {
  const query = useAppQuery('profiles', ['list'], readProfiles, { initialData: initialProfiles, staleTime: 30_000, refetchOnMount: false, refetchOnWindowFocus: false });
  const profiles = query.data ?? initialProfiles;
  const authorization = useMonitoringStatus(!readOnly);
  const refresh = useMonitoringRefresh(!readOnly && authorization.data?.authorized === true);
  useOperationError(query.error?.message || refresh.error || authorization.error?.message);
  const canCreate = usePermission('profiles:create');
  const router = useRouter();
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const rows = useMemo(() => {
    const query = search.trim().replace(/^@/, '').toLocaleLowerCase('pt-BR');
    return profiles.filter(profile => (status === 'all' || (status === 'active' ? profile.enabled : !profile.enabled)) && `${profile.instagram_username || profile.username} ${profile.username} ${profile.snapshot?.fullName || ''}`.toLocaleLowerCase('pt-BR').includes(query));
  }, [profiles, search, status]);
  const columns: ColumnsType<Registration> = [
    { title: 'Perfil', key: 'profile', width: 320, render: (_, profile) => <Link href={`/profiles/${encodeURIComponent(profile.username)}`} className="table-profile">
      <span className="avatar"><ProfileAvatar src={profile.snapshot?.imageUrl?.startsWith('data:image/webp;base64,') ? profile.snapshot.imageUrl : profile.snapshot?.imageUrl ? apiAssetUrl(`/profiles/${encodeURIComponent(profile.username)}/avatar?version=${encodeURIComponent(profile.snapshot?.fetchedAt || '')}`) : null} name={profile.username} /></span>
      <span><strong>@{profile.instagram_username || profile.username}{profile.snapshot?.isVerified && <VerifiedBadge />}</strong><small>{profile.snapshot?.fullName || 'Aguardando dados iniciais'}</small></span>
    </Link> },
    { title: 'Nicho', key: 'niche', width: 160, render: (_, profile) => {
      const choice = profile.analysis?.answers?.niche?.choice;
      const specialty = profile.analysis?.answers?.subniche?.choice;
      return <div className="table-niche"><span>{choice ? analysisChoices[choice] || choice : 'Não analisado'}</span>
        {specialty && specialty !== 'unclear' && specialty !== 'other' && <small>{analysisChoices[specialty] || specialty}</small>}</div>;
    } },
    { title: 'Seguidores', key: 'followers', width: 110, align: 'right', render: (_, profile) => number(profile.snapshot?.counts?.followers) },
    { title: 'Publicações', key: 'posts', width: 110, align: 'right', render: (_, profile) => number(profile.snapshot?.counts?.posts) },
    { title: 'Monitoramento', key: 'enabled', width: 125, render: (_, profile) => <span className={`monitoring-status ${profile.enabled ? 'is-active' : 'is-paused'}`}><i aria-hidden="true" />{profile.enabled ? 'Ativo' : 'Pausado'}</span> },
    { title: 'Próxima coleta', dataIndex: 'next_run_at', width: 160, render: value => date(value) },
    { title: 'Ações', key: 'actions', className: 'table-actions-column', width: 88, render: (_, profile) => <div className="table-actions">
      {!readOnly && <DeleteProfileButton username={profile.username} iconOnly />}</div> },
  ];
  return <>
    <div className="profiles-toolbar"><TableToolbar search={search} onSearch={value => { setSearch(value); }} placeholder="Buscar por usuário ou nome…"
      filter={status} onFilter={value => { setStatus(value); }} filterLabel="Filtrar por monitoramento"
      options={[{ value: 'all', label: 'Todos os perfis' }, { value: 'active', label: 'Monitoramento ativo' }, { value: 'paused', label: 'Monitoramento pausado' }]}
      action={<div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{!readOnly && <MonitoringAuthorization initialConnections={connections} authorized={authorization.data?.authorized === true} />} {!readOnly && canCreate ? <Button type="primary" icon={<Plus size={15} />} onClick={() => setAdding(true)}>Adicionar perfil</Button> : null}</div>} /></div>
    <DataTable<Registration> rowKey="username" columns={readOnly ? columns.filter(column => column.key !== 'actions') : columns} rows={rows} scrollWidth={1120} resetKey={`${search}:${status}`} rowLabel="perfis"
      onRow={profile => ({
        tabIndex: 0,
        className: 'profile-table-row',
        'aria-label': `Abrir métricas de @${profile.instagram_username || profile.username}`,
        onClick: event => {
          if (!(event.target as HTMLElement).closest('a, button, input, [role="alert"]')) router.push(`/profiles/${encodeURIComponent(profile.username)}`);
        },
        onKeyDown: event => {
          if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            router.push(`/profiles/${encodeURIComponent(profile.username)}`);
          }
        },
      })}
      emptyText={<TableEmptyState filtered={!!search.trim() || status !== 'all'} title={search.trim() || status !== 'all' ? 'Nenhum perfil encontrado' : 'Adicione seu primeiro perfil'} description={search.trim() || status !== 'all' ? 'Tente outro nome ou limpe os filtros para ver todos os perfis.' : 'Acompanhe as métricas e as publicações dos perfis da sua marca em um só lugar.'} actionLabel={search.trim() || status !== 'all' ? 'Limpar filtros' : 'Adicionar perfil'} onAction={search.trim() || status !== 'all' ? () => { setSearch(''); setStatus('all'); } : !readOnly && canCreate ? () => setAdding(true) : undefined} />} />
    <Modal title="Adicionar perfil" width={480} centered footer={null} open={adding} onCancel={() => setAdding(false)} destroyOnHidden>
      <AddProfileForm onAdded={() => setAdding(false)} onCancel={() => setAdding(false)} />
    </Modal>
  </>;
}
