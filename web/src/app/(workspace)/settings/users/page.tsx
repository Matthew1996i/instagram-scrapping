import { serverQuery } from '@/core/query/server-query';
import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { WorkspaceManager } from '@/components/workspaces/workspace-manager';
import { management } from '@/services/workspaces/workspaces.service';
export const metadata = { title: 'Usuários e convites' };

export const dynamic = 'force-dynamic';
export default async function Page() {
  const data = await serverQuery('workspaces', ['management', 'members'], () => management('members'));
  return <AppShell heading={<div className="home-topbar-heading"><h1>Usuários e convites</h1><p>Gerencie as pessoas e os convites do workspace.</p></div>}><WorkspaceManager data={data} names={[]} section='members' /></AppShell>;
}
