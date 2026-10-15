'use client';
import { useState } from 'react';
import { useAppMutation, useSessionMutation } from '@/core/query/use-app-query';
import { AppDrawer } from '@/components/drawer/app-drawer';
import { App, Button, Input } from 'antd';
import { useRouter } from 'next/navigation';
import { Building2 } from 'lucide-react';
import { createWorkspace, updateWorkspace } from '@/services/workspaces/workspaces.actions';
import { workspaceSchema } from '@/services/workspaces/workspaces.validation';
export const WorkspaceNameDrawer = ({ mode, initialName, workspaceId, navigateAfterCreate = true, onClose }: { mode: 'create' | 'edit'; initialName: string; workspaceId?: string; navigateAfterCreate?: boolean; onClose: () => void }) => {
  const [name, setName] = useState(initialName), [error, setError] = useState('');
  const { message } = App.useApp(), router = useRouter();
  const createMutation = useSessionMutation('workspaces', createWorkspace);
  const updateMutation = useAppMutation('workspaces', (value: { name: string }) => updateWorkspace(value, workspaceId), ['workspaces', 'account']);
  const busy = createMutation.isPending || updateMutation.isPending;
  const save = async () => {
    if (busy) return;
    const parsed = workspaceSchema.safeParse({ name });
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    try {
      const result = await (mode === 'edit' ? updateMutation.mutateAsync(parsed.data) : createMutation.mutateAsync(parsed.data));
      if ('error' in result) { message.error(result.error); return; }
      message.success(result.message); onClose();
      if (mode === 'create' && navigateAfterCreate) router.push('/');
      router.refresh();
    } catch { message.error('Não foi possível salvar o workspace.'); }
  }
  return <AppDrawer open rootClassName="workspace-drawer" title={mode === 'edit' ? 'Editar workspace' : 'Adicionar workspace'} size={440} onClose={onClose} footer={<><Button disabled={busy} onClick={onClose}>Cancelar</Button><Button type="primary" loading={busy} onClick={() => void save()}>{mode === 'edit' ? 'Salvar alterações' : 'Criar workspace'}</Button></>}>
    <form className="workspace-editor" onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="workspace-editor-intro"><Building2 size={22} /><p>{mode === 'edit' ? 'Atualize como seu workspace aparece para as pessoas da equipe.' : 'Um espaço para organizar os perfis e os acessos da sua equipe.'}</p></div>
      <label htmlFor="workspace-name">Nome do workspace<Input id="workspace-name" autoFocus maxLength={100} value={name} status={error ? 'error' : undefined} aria-invalid={!!error} aria-describedby={error ? 'workspace-name-error' : 'workspace-name-hint'} onChange={event => { setName(event.target.value); setError(''); }} placeholder="Ex.: Minha equipe" /></label>
      {error ? <p id="workspace-name-error" role="alert">{error}</p> : <small id="workspace-name-hint">Use um nome que sua equipe reconheça.</small>}
    </form>
  </AppDrawer>;
}
