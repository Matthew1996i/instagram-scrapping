import { serverQuery } from '@/core/query/server-query';
import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { WorkspaceManager } from '@/components/workspaces/workspace-manager';
import { management } from '@/services/workspaces/workspaces.service';
export const metadata = { title: 'Permissões' };

export const dynamic = 'force-dynamic';
export default async function Page() {
  const data = await serverQuery('workspaces', ['management', 'roles'], () => management('roles'));
  return <AppShell heading={<div className="home-topbar-heading"><h1>Permissões</h1><p>Defina conjuntos de permissões para os grupos da equipe.</p></div>}><WorkspaceManager data={data} names={[]} section='roles' /></AppShell>;
}
