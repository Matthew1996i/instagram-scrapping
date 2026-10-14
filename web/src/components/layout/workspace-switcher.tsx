'use client';
import { useState } from 'react';
import { App, Dropdown } from 'antd';
import { Building2, ChevronDown, Plus, Settings2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useWorkspace } from './workspace-provider';
import { WorkspaceNameDrawer } from './workspace-name-drawer';
import { changeWorkspace } from '@/services/workspaces/workspaces.actions';
export const WorkspaceSwitcher = () => {
  const { context, workspaces } = useWorkspace(), { message } = App.useApp(), router = useRouter();
  const [busy, setBusy] = useState(false), [creating, setCreating] = useState(false);
  const select = async (key: string) => {
    if (key === 'manage') { router.push('/settings/workspaces'); return; }
    if (key === 'create') { setCreating(true); return; }
    if (key === context?.workspace.id) return;
    setBusy(true);
    try {
      const result = await changeWorkspace(key);
      if (result.error) message.error(result.error);
      else { message.success(result.message); router.push('/'); router.refresh(); }
    } catch { message.error('Não foi possível trocar o workspace.'); } finally { setBusy(false); }
  };
  return <><Dropdown trigger={['click']} placement="topLeft" classNames={{ root: 'sidebar-account-popup' }} menu={{ selectedKeys: context ? [context.workspace.id] : [], onClick: ({ key }) => void select(key), items: [
    ...workspaces.map(workspace => ({ key: workspace._id, label: workspace.name })),
    { type: 'divider' }, { key: 'manage', label: 'Gerenciar workspaces', icon: <Settings2 size={12} strokeWidth={1.6} /> }, { key: 'create', label: 'Adicionar workspace', icon: <Plus size={12} strokeWidth={1.6} /> },
  ] }}><button type="button" className="sidebar-workspace-switcher" disabled={busy} aria-label={`Escolher workspace: ${context?.workspace.name || ''}`} title={context?.workspace.name}>
    <Building2 className="workspace-switcher-icon" size={14} strokeWidth={1.6} aria-hidden="true" /><span className="sidebar-workspace-copy"><strong><span>{context?.workspace.name || 'Meu workspace'}</span><ChevronDown size={12} /></strong><small>Workspace</small></span>
  </button></Dropdown>{creating && <WorkspaceNameDrawer mode="create" initialName="" onClose={() => setCreating(false)} />}</>;
};
