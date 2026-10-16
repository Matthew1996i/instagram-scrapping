'use client';
import { useState } from 'react';
import { Button, Tag, Tooltip } from 'antd';
import { Link2, RefreshCw, Unplug, ScanEye } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { DataTable } from '@/components/table/data-table';
import { TableEmptyState } from '@/components/feedback/table-empty-state';
import { TableToolbar } from '@/components/layout/table-toolbar';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { useOperationError } from '@/components/layout/use-operation-error';
import { useAppQuery } from '@/core/query/use-app-query';
import { canConnectAction } from '@/services/workspaces/workspaces.types';
import { readConnectedProfiles } from '@/services/connections/connections.actions';
import type { ConnectedProfile } from '@/services/connections/connections.types';
import { date, number } from '@/shared/format';
import Link from 'next/link';
import { useInstagramConnections } from './use-instagram-connections';
import { ConfirmTableAction } from '@/components/table/confirm-table-action';
import { InstagramIcon } from '@/components/icons/instagram-icon';
import { ProfileAvatar } from './profile-avatar';

export function ConnectedProfilesTable({ profiles, initialError }: { profiles: ConnectedProfile[]; initialError?: string }) {
  const { context } = useWorkspace(), router = useRouter();
  const [search, setSearch] = useState(''), [filter, setFilter] = useState('all');
  const query = useAppQuery('profiles', ['connected'], readConnectedProfiles, { initialData: profiles, staleTime: 0, refetchOnMount: 'always',
    ...(initialError ? { initialDataUpdatedAt: 0 } : {}), refetchOnWindowFocus: true });
  const error = query.error?.message || (!query.isFetchedAfterMount ? initialError : undefined);
  useOperationError(error);
  const connected = query.isError ? [] : query.data ?? profiles;
  const canConnect = canConnectAction(context?.workspace, 'create');
  const canReconnect = canConnectAction(context?.workspace, 'update'), canDisconnect = canConnectAction(context?.workspace, 'delete');
  const connectionActions = useInstagramConnections();
  const rows = connected.filter(profile => (!search.trim() || `${profile.username} ${profile.name}`.toLowerCase().includes(search.trim().replace(/^@/, '').toLowerCase())) &&
    (filter === 'all' || (filter === 'available' ? profile.available : !profile.available)));
  const filtered = !!search.trim() || filter !== 'all';
  return <>
    <div className="profiles-toolbar"><TableToolbar search={search} onSearch={setSearch} placeholder="Buscar conta conectada por usuário ou nome…"
      filter={filter} onFilter={setFilter} filterLabel="Atualização dos dados"
      options={[{ value: 'all', label: 'Todos os perfis conectados' }, { value: 'available', label: 'Dados disponíveis' }, { value: 'unavailable', label: 'Atualização indisponível' }]}
      action={canConnect ? <Button type="primary" loading={connectionActions.connecting} icon={<Link2 size={15} />} onClick={() => void connectionActions.start()}>Conectar Instagram</Button> : undefined} /></div>
    <DataTable<ConnectedProfile> rowKey="connectionId" rows={rows} rowLabel="perfis" resetKey={`${search}:${filter}`} onRow={profile => ({ tabIndex: 0, className: 'profile-table-row',
      'aria-label': `Abrir informações de @${profile.username}`, onClick: event => {
        if (!(event.target as HTMLElement).closest('a, button, input')) router.push(`/connected-profiles/${encodeURIComponent(profile.username)}`);
      }, onKeyDown: event => { if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) {
        event.preventDefault(); router.push(`/connected-profiles/${encodeURIComponent(profile.username)}`);
      } } })} columns={[
      { title: 'Perfil conectado', key: 'profile', width: 320, render: (_, profile) => <Link href={`/connected-profiles/${encodeURIComponent(profile.username)}`} className="table-profile">
        <span className="avatar"><ProfileAvatar src={profile.imageUrl} name={profile.name || profile.username} /></span>
        <span><strong>@{profile.username}</strong><small>{profile.name}</small></span></Link> },
      { title: 'Rede social', key: 'network', width: 110, render: () => <Tooltip title="Instagram"><span role="img" aria-label="Instagram"><InstagramIcon /></span></Tooltip> },
      { title: 'Seguidores', key: 'followers', width: 130, align: 'right', render: (_, profile) => number(profile.followers) },
      { title: 'Publicações', key: 'posts', width: 130, align: 'right', render: (_, profile) => number(profile.posts) },
      { title: 'Monitoramento', key: 'monitoring', width: 150, render: (_, profile) => <Tag color={profile.monitoringAuthorized ? 'green' : 'default'}>{profile.monitoringAuthorized ? 'Habilitado' : 'Não autorizado'}</Tag> },
      { title: 'Dados', key: 'available', width: 180, render: (_, profile) => <Tooltip title={profile.error}><Tag color={profile.available ? 'green' : 'orange'}>{profile.available ? 'Atualizados' : 'Atualização indisponível'}</Tag></Tooltip> },
      { title: 'Conectado em', key: 'connectedAt', width: 180, render: (_, profile) => date(profile.connectedAt) },
      { title: 'Atualizado em', key: 'fetchedAt', width: 180, render: (_, profile) => date(profile.fetchedAt) },
      ...(canReconnect || canDisconnect ? [{ title: 'Ações', key: 'actions', width: 120, className: 'table-actions-column',
        render: (_: unknown, profile: ConnectedProfile) => <div className="workspace-row-actions">
          {canDisconnect && profile.monitoringAuthorized && <ConfirmTableAction label={`Desabilitar Monitoramento de @${profile.username}`} disabled={connectionActions.disconnecting}
            title="Desabilitar o Monitoramento?" description="Remove a autorização de Monitoramento. Sua conexão do Instagram para métricas será mantida." confirmText="Desabilitar"
            icon={<ScanEye size={15} />} onConfirm={() => connectionActions.disableMonitoring(profile.connectionId)} />}
          {canReconnect && <ConfirmTableAction label={`Reconectar @${profile.username}`} disabled={connectionActions.connecting || connectionActions.disconnecting} title="Reconectar esta conta do Instagram?"
            description="Você será levado ao Instagram para renovar a autorização desta conta." confirmText="Reconectar" danger={false}
            icon={<RefreshCw size={15} />} onConfirm={() => connectionActions.start(profile.connectionId)} />}
          {canDisconnect && <ConfirmTableAction label={`Desconectar @${profile.username}`} disabled={connectionActions.connecting || connectionActions.disconnecting} title="Desconectar esta conta do Lince?"
            description="A autorização armazenada será removida. Os dados já coletados serão preservados." confirmText="Desconectar"
            icon={<Unplug size={15} />} onConfirm={() => connectionActions.disconnect(profile.connectionId)} />}
        </div> }] : []),
    ]} emptyText={<TableEmptyState actionDisabled={!error && !filtered && connectionActions.connecting} showFallback={false} filtered={filtered}
      title={error ? 'Não foi possível carregar seus perfis' : filtered ? 'Nenhum perfil encontrado' : 'Conecte seu primeiro perfil'}
      description={error ? 'Tente novamente para carregar as contas conectadas.' : filtered ? 'Ajuste a busca ou limpe os filtros.' : 'As contas autorizadas na integração do Instagram aparecem aqui.'}
      actionLabel={error ? 'Tentar novamente' : filtered ? 'Limpar filtros' : 'Conectar Instagram'}
      onAction={error ? () => { void query.refetch(); } : filtered ? () => { setSearch(''); setFilter('all'); } : canConnect ? () => { void connectionActions.start(); } : undefined} />} />
  </>;
}
