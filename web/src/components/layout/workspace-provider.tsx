'use client';
import { useEffect, createContext, useContext } from 'react';
import { App } from 'antd';
import { changeWorkspace } from '@/services/workspaces/workspaces.actions';
import { usePathname, useRouter } from 'next/navigation';
import type { AuthContext } from '@/services/workspaces/workspaces.types';
const Context = createContext<{ context?: AuthContext; workspaces: { _id: string; name: string; icon?: string }[] }>({ workspaces: [] });
export const useWorkspace = () => useContext(Context);
export function WorkspaceProvider({ children, context, workspaces }: { children: React.ReactNode; context?: AuthContext; workspaces: { _id: string; name: string; icon?: string }[] }) {
  const router = useRouter(), pathname = usePathname(), { message } = App.useApp();
  useEffect(() => { if (context?.recoverWorkspace) void changeWorkspace(context.workspace.id).then(result => {
    if (result.error) message.error(result.error); else { message.info('Seu acesso ao workspace foi removido. Você voltou ao seu workspace pessoal.'); router.push('/'); router.refresh(); }
  }); }, [context?.recoverWorkspace, context?.workspace.id, message, router]);
  useEffect(() => { if (context && pathname !== '/workspace-invitation' && sessionStorage.getItem('radar_invitation')) router.push('/workspace-invitation'); }, [context, pathname, router]);
  return <Context.Provider value={{ context, workspaces }}>{children}</Context.Provider>;
}

export function usePermission(permission: string, username?: string) {
  const { context } = useWorkspace();
  return !!context?.workspace.grants.some(g => g.permissions.includes(permission) && (username === undefined || g.profiles === null || g.profiles.includes(username)));
}
