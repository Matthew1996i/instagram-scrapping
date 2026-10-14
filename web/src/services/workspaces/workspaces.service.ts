import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { iamBase, sessionToken } from '@/core/auth/session';
import type { AuthContext, Management } from './workspaces.types';
class WorkspaceError extends Error { constructor(message: string, readonly status: number) { super(message); } }
export const workspaceCookie = 'radar_workspace';
export async function workspaceRequest<T>(path: string, init?: RequestInit, selected?: string): Promise<T> {
  const token = await sessionToken();
  if (!token) redirect('/login');
  const workspace = selected !== undefined ? selected : (await cookies()).get(workspaceCookie)?.value;
  const response = await fetch(`${iamBase()}${path}`, { ...init, cache: 'no-store', signal: AbortSignal.timeout(5000),
    headers: { ...init?.headers, authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(workspace ? { 'x-workspace-id': workspace } : {}) } });
  if (response.status === 401) redirect('/login');
  const body = await response.json();
  if (!response.ok) throw new WorkspaceError(body.error || body.message || 'Não foi possível concluir a operação.', response.status);
  return body as T;
}
export async function authContext(): Promise<AuthContext | undefined> {
  const token = await sessionToken();
  if (!token) return undefined;
  const selected = (await cookies()).get(workspaceCookie)?.value;
  async function read(workspace?: string) {
    const response = await fetch(`${iamBase()}/auth/me`, { cache: 'no-store', signal: AbortSignal.timeout(5000),
      headers: { authorization: `Bearer ${token}`, ...(workspace ? { 'x-workspace-id': workspace } : {}) } });
    if (response.status === 401) return undefined;
    const body = await response.json();
    if (!response.ok) throw new WorkspaceError(body.message || 'Serviço de identidade indisponível.', response.status);
    return body as AuthContext;
  }
  try { return await read(selected); } catch (error) {
    if (!(error instanceof WorkspaceError) || error.status !== 403) throw error;
    const context = await read(); return context ? { ...context, recoverWorkspace: true } : undefined;
  }
}
export async function management(resource: 'roles' | 'groups' | 'members') {
  const context = await workspaceRequest<AuthContext>('/auth/me');
  const { canConfigure } = await import('./workspaces.types');
  if (!canConfigure(context.workspace, 'read', resource === 'roles' ? 'access-profiles' : resource === 'members' ? 'users' : 'groups')) redirect('/');
  return workspaceRequest<Management>(`/workspaces/${context.workspace.id}/${resource}`);
}
