import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { WorkspaceManager } from '@/components/workspaces/workspace-manager';
import { management } from '@/services/workspaces/workspaces.service';
import { listProfiles } from '@/services/profiles/profiles.service';
export const metadata = { title: 'Perfis de acesso' };

export const dynamic = 'force-dynamic';
export default async function Page() {
  const data = await management('roles');
  const profiles = await listProfiles();
  return <AppShell heading={<div className="home-topbar-heading"><h1>Perfis de acesso</h1><p>Defina as permissões de cada perfil de acesso.</p></div>}><WorkspaceManager data={data} names={profiles.map(p => p.username)} section='roles' /></AppShell>;
}
