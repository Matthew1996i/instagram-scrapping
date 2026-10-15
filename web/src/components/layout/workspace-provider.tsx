'use client';
import { useEffect, createContext, useContext } from 'react';
import { App } from 'antd';
import { changeWorkspace } from '@/services/workspaces/workspaces.actions';
import { usePathname, useRouter } from 'next/navigation';
import type { AuthContext } from '@/services/workspaces/workspaces.types';
import { useAppQuery, useSessionMutation } from '@/core/query/use-app-query';
import { readAccountContext, readWorkspaceSelector } from '@/services/workspaces/workspaces.actions';
const Context = createContext<{ context?: AuthContext; workspaces: { _id: string; name: string; icon?: string }[] }>({ workspaces: [] });
export const useWorkspace = () => useContext(Context);
export function WorkspaceProvider({ children, context: initialContext, workspaces: initialWorkspaces }: { children: React.ReactNode; context?: AuthContext; workspaces: { _id: string; name: string; icon?: string }[] }) {
  const accountQuery = useAppQuery('account', ['context'], readAccountContext, { initialData: initialContext ?? null, enabled: !!initialContext });
  const workspacesQuery = useAppQuery('workspaces', ['selector'], readWorkspaceSelector, { initialData: initialWorkspaces, enabled: !!initialContext });
  const context = accountQuery.data === null ? undefined : accountQuery.data ?? initialContext, workspaces = workspacesQuery.data ?? initialWorkspaces;
  const recovery = useSessionMutation('workspaces', changeWorkspace);
  const router = useRouter(), pathname = usePathname(), { message } = App.useApp();
  useEffect(() => { if (initialContext && accountQuery.data === null) { router.replace('/login'); router.refresh(); } }, [initialContext, accountQuery.data, router]);
  useEffect(() => { if (context?.recoverWorkspace) void recovery.mutateAsync(context.workspace.id).then(result => {
    if (result.error) message.error(result.error); else { message.info('Seu acesso ao workspace foi removido. Você voltou ao seu workspace pessoal.'); router.push('/'); router.refresh(); }
  }).catch(error => message.error(error instanceof Error ? error.message : 'Não foi possível recuperar o workspace.')); }, [context?.recoverWorkspace, context?.workspace.id, message, router, recovery.mutateAsync]);
  useEffect(() => {
    if (context && initialContext && (context.user.id !== initialContext.user.id || context.workspace.id !== initialContext.workspace.id ||
      JSON.stringify(context.workspace.grants) !== JSON.stringify(initialContext.workspace.grants))) router.refresh();
  }, [context, initialContext, router]);
  useEffect(() => { if (context && pathname !== '/workspace-invitation' && sessionStorage.getItem('radar_invitation')) router.push('/workspace-invitation'); }, [context, pathname, router]);
  return <Context.Provider value={{ context, workspaces }}>{children}</Context.Provider>;
}

export function usePermission(permission: string, username?: string) {
  const { context } = useWorkspace();
  return !!context?.workspace.grants.some(g => g.permissions.includes(permission) && (username === undefined || g.profiles === null || g.profiles.includes(username)));
}
