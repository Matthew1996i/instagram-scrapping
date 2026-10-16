'use client';
import { useState } from 'react';
import { App, Button, Modal, Popconfirm, Select } from 'antd';
import { ScanEye, Unplug } from 'lucide-react';
import Link from 'next/link';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { useOperationError } from '@/components/layout/use-operation-error';
import { useAppMutation, useAppQuery } from '@/core/query/use-app-query';
import { fetchSavedConnections } from '@/services/connections/connections.client';
import { removeMonitoringAuthorization } from '@/services/connections/connections.actions';
import type { ConnectionsResult } from '@/services/connections/connections.types';
import { ProfileAvatar } from './profile-avatar';
import { canConnectAction } from '@/services/workspaces/workspaces.types';
import { useInstagramConnections } from './use-instagram-connections';
export function MonitoringAuthorization({ authorized, initialConnections }: { authorized: boolean; initialConnections?: ConnectionsResult }) {
  const { context } = useWorkspace(), { message } = App.useApp();
  const [open, setOpen] = useState(false), [selected, setSelected] = useState<string>();
  const allowed = canConnectAction(context?.workspace, 'read') && canConnectAction(context?.workspace, 'update');
  const query = useAppQuery('connections', ['list'], fetchSavedConnections, { enabled: open && allowed, initialData: initialConnections, staleTime: 0, refetchOnWindowFocus: false });
  const remove = useAppMutation('connections', removeMonitoringAuthorization, ['connections', 'profiles']);
  const actions = useInstagramConnections();
  useOperationError(query.error?.message);
  const accounts = query.data?.connections.filter(account => account.status === 'connected') || [];
  const enabled = accounts.filter(account => account.monitoringAuthorized);
  const available = accounts.filter(account => !account.monitoringAuthorized);
  const active = available.some(account => account._id === selected) ? selected : undefined;
  const disconnect = async (id: string) => {
    try { await remove.mutateAsync(id); void message.success('Autorização de Monitoramento removida.'); setOpen(false); }
    catch (error) { void message.error(error instanceof Error ? error.message : 'Não foi possível remover a autorização.'); }
  };
  if (!allowed) return null;
  return <><Button icon={<ScanEye size={15} />} onClick={() => setOpen(true)}>{authorized ? 'Gerenciar autorização' : 'Autorizar Monitoramento'}</Button>
    <Modal title={authorized ? 'Gerenciar autorização' : 'Autorizar Monitoramento'} width={480} centered open={open} onCancel={() => setOpen(false)} destroyOnHidden
      footer={available.length > 0 ? <Button type="primary" disabled={!active || query.isPending} loading={actions.connecting} onClick={() => active && void actions.enableMonitoring(active)}>Continuar na Meta</Button> : null}>
      <div className="workspace-editor">
        {enabled.map(account => <div key={account._id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 0' }}>
          <span style={{ width: 32, height: 32, flex: 'none' }}><ProfileAvatar src={account.imageUrl} name={account.name} /></span>
          <span style={{ flex: 1 }}><strong>{account.name}</strong><br /><small>@{account.username}</small></span>
          {canConnectAction(context?.workspace, 'delete') && <Popconfirm title="Desabilitar o Monitoramento?" description="Remove esta autorização do Lince. A conexão do Instagram para suas métricas será mantida." okText="Desabilitar" cancelText="Cancelar" onConfirm={() => disconnect(account._id)}>
            <Button danger icon={<Unplug size={15} />} loading={remove.isPending}>Desabilitar</Button>
          </Popconfirm>}
        </div>)}
        {available.length > 0 && <label>Conta que autoriza o monitoramento<Select aria-label="Conta que autoriza o monitoramento" placeholder="Selecione um dos seus perfis" loading={query.isPending} value={active} onChange={setSelected}
          options={available.map(account => ({ value: account._id, label: <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span style={{ width: 24, height: 24, flex: 'none' }}><ProfileAvatar src={account.imageUrl} name={account.name} /></span><span>@{account.username} · {account.name}</span></span> }))} /></label>}
        {!query.isPending && !query.isError && !accounts.length && <p>Primeiro, conecte uma conta em <Link href="/">Seus perfis</Link>.</p>}
      </div>
    </Modal></>;
}
