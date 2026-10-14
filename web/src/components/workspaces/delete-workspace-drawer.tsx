'use client';
import { useState } from 'react';
import { App, Button, Input } from 'antd';
import { useRouter } from 'next/navigation';
import { AppDrawer } from '@/components/drawer/app-drawer';
import { deleteWorkspace } from '@/services/workspaces/workspaces.actions';
import type { WorkspaceListItem } from '@/services/workspaces/workspaces.types';
export const DeleteWorkspaceDrawer = ({ workspace, onClose }: { workspace: WorkspaceListItem; onClose: () => void }) => {
  const [confirmation, setConfirmation] = useState(''), [busy, setBusy] = useState(false);
  const { message } = App.useApp(), router = useRouter();
  const matched = confirmation === workspace.name;
  const remove = async () => {
    if (!matched || busy) return;
    setBusy(true);
    try {
      const result = await deleteWorkspace(workspace._id, confirmation);
      if ('error' in result) { message.error(result.error); return; }
      message.success(result.message); onClose(); router.refresh();
    } catch { message.error('Não foi possível excluir o workspace.'); } finally { setBusy(false); }
  };
  return <AppDrawer open title="Excluir workspace" size={440} onClose={busy ? undefined : onClose} maskClosable={!busy} keyboard={!busy}
    footer={<><Button disabled={busy} onClick={onClose}>Cancelar</Button><Button danger type="primary" disabled={!matched} loading={busy} onClick={() => void remove()}>Excluir workspace</Button></>}>
    <div className="workspace-editor"><p>O workspace <strong>{workspace.name}</strong> deixará de estar disponível para você e sua equipe.</p>
      <label htmlFor="workspace-delete-name"><span>Digite <strong>{workspace.name}</strong> para confirmar</span><Input id="workspace-delete-name" autoFocus autoComplete="off" value={confirmation} disabled={busy} onChange={event => setConfirmation(event.target.value)} onPressEnter={() => void remove()} aria-describedby="workspace-delete-hint" /></label>
      <small id="workspace-delete-hint">O nome deve ser idêntico, incluindo letras maiúsculas, acentos e espaços.</small>
    </div>
  </AppDrawer>;
};
