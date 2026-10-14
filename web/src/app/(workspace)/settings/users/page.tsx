import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { WorkspaceManager } from '@/components/workspaces/workspace-manager';
import { management } from '@/services/workspaces/workspaces.service';
import { listProfiles } from '@/services/profiles/profiles.service';
export const metadata = { title: 'Usuários e convites' };

export const dynamic = 'force-dynamic';
export default async function Page() {
  const data = await management('members');
  const profiles = await listProfiles();
  return <AppShell heading={<div className="home-topbar-heading"><h1>Usuários e convites</h1><p>Gerencie as pessoas e os convites do workspace.</p></div>}><WorkspaceManager data={data} names={profiles.map(p => p.username)} section='members' /></AppShell>;
}
