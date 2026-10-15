'use server';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { authContext, management, workspaceCookie, workspaceRequest } from './workspaces.service';
import type { AuthContext, WorkspaceListItem } from './workspaces.types';
export async function readAccountContext() { return await authContext() ?? null; }
export async function readWorkspaceManagement(resource: 'roles' | 'groups' | 'members') { return management(resource); }
export async function readWorkspaces() { return (await workspaceRequest<{ workspaces: WorkspaceListItem[] }>('/workspaces')).workspaces; }
export async function readWorkspaceSelector() { return (await readWorkspaces()).map(workspace => ({ _id: workspace._id, name: workspace.name })); }
export async function changeWorkspace(id: string) {
  try { await workspaceRequest('/auth/me', undefined, id);
    (await cookies()).set(workspaceCookie, id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
    revalidatePath('/', 'layout'); return { message: 'Workspace alterado.' };
  } catch (error) { return { error: error instanceof Error ? error.message : 'Não foi possível trocar o workspace.' }; }
}
export async function mutateWorkspace(resource: string, method: string, id: string | undefined, input: unknown) {
  try {
    if (!['roles', 'groups', 'members', 'invitations'].includes(resource) || !['POST', 'PUT', 'DELETE'].includes(method)) throw new Error('Operação inválida.');
    const { workspace } = await workspaceRequest<AuthContext>('/auth/me');
    const result = await workspaceRequest<{ message: string }>(`/workspaces/${workspace.id}/${resource}${id ? `/${encodeURIComponent(id)}` : ''}`, { method, body: JSON.stringify(input) });
    revalidatePath('/settings', 'layout'); return result;
  } catch (error) { return { error: error instanceof Error ? error.message : 'Não foi possível salvar.' }; }
}
export async function acceptInvitation(token: string) {
  try { const result = await workspaceRequest<{ message: string; workspaceId: string }>('/workspace-invitations/accept', { method: 'POST', body: JSON.stringify({ token }) });
    await changeWorkspace(result.workspaceId); return { message: result.message };
  } catch (error) { return { error: error instanceof Error ? error.message : 'Convite inválido.' }; }
}
export async function createWorkspace(input: unknown) {
  try {
    const { workspaceSchema } = await import('./workspaces.validation');
    const parsed = workspaceSchema.safeParse(typeof input === 'string' ? { name: input } : input);
    if (!parsed.success) return { error: parsed.error.issues[0].message };
    const result = await workspaceRequest<{ message: string; workspaceId: string }>('/workspaces', { method: 'POST', body: JSON.stringify(parsed.data) });
    const selected = await changeWorkspace(result.workspaceId);
    if (selected.error) return { error: selected.error };
    return result;
  } catch (error) { return { error: error instanceof Error ? error.message : 'Não foi possível criar o workspace.' }; }
}

export async function updateWorkspace(input: unknown, workspaceId?: string) {
  try {
    const { workspaceSchema } = await import('./workspaces.validation');
    const parsed = workspaceSchema.safeParse(typeof input === 'string' ? { name: input } : input);
    if (!parsed.success) return { error: parsed.error.issues[0].message };
    const { workspace } = await workspaceRequest<AuthContext>('/auth/me');
    const result = await workspaceRequest<{ message: string; workspaceId: string; name: string }>(`/workspaces/${workspaceId || workspace.id}`, { method: 'PUT', body: JSON.stringify(parsed.data) });
    revalidatePath('/', 'layout'); return result;
  } catch (error) { return { error: error instanceof Error ? error.message : 'Não foi possível editar o workspace.' }; }
}

export async function deleteWorkspace(id: string, confirmationName: string) {
  try {
    const result = await workspaceRequest<{ message: string }>(`/workspaces/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ confirmationName }) });
    const jar = await cookies();
    if (jar.get(workspaceCookie)?.value === id) jar.delete(workspaceCookie);
    revalidatePath('/', 'layout');
    return result;
  } catch (error) { return { error: error instanceof Error ? error.message : 'Não foi possível excluir o workspace.' }; }
}

export async function previewInvitation(token: string) {
  try {
    const { iamBase } = await import('@/core/auth/session');
    const response = await fetch(`${iamBase()}/workspace-invitations/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }), cache: 'no-store', signal: AbortSignal.timeout(5000) });
    const body = await response.json();
    if (!response.ok) return { error: body.message as string };
    return { invitation: body as { email: string; workspaceName: string; expiresAt: string; hasAccount: boolean } };
  } catch { return { error: 'Não foi possível verificar o convite. Tente novamente.' }; }
}
