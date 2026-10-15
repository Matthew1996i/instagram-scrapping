import { serverQuery } from '@/core/query/server-query';
import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { WorkspacesManager } from '@/components/workspaces/workspaces-manager';
import { workspaceRequest } from '@/services/workspaces/workspaces.service';
import type { AuthContext, WorkspaceListItem } from '@/services/workspaces/workspaces.types';
export const metadata = { title: 'Workspaces' };

export const dynamic = 'force-dynamic';
export default async function Page() {
  const [{ workspaces }, context] = await Promise.all([
    serverQuery('workspaces', ['list'], () => workspaceRequest<{ workspaces: WorkspaceListItem[] }>('/workspaces')), serverQuery('account', ['context'], () => workspaceRequest<AuthContext>('/auth/me')),
  ]);
  return <AppShell heading={<div className="home-topbar-heading"><h1>Workspaces</h1><p>Crie e gerencie os espaços da sua conta.</p></div>}>
    <WorkspacesManager workspaces={workspaces} userId={context.user.id} activeId={context.workspace.id} />
  </AppShell>;
}
