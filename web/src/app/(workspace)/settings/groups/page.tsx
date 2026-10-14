import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { WorkspaceManager } from '@/components/workspaces/workspace-manager';
import { management } from '@/services/workspaces/workspaces.service';
import { listProfiles } from '@/services/profiles/profiles.service';
export const metadata = { title: 'Grupos' };

export const dynamic = 'force-dynamic';
export default async function Page() {
  const data = await management('groups');
  const profiles = await listProfiles();
  return <AppShell heading={<div className="home-topbar-heading"><h1>Grupos</h1><p>Organize as pessoas e os perfis de acesso do workspace.</p></div>}><WorkspaceManager data={data} names={profiles.map(p => p.username)} section='groups' /></AppShell>;
}
