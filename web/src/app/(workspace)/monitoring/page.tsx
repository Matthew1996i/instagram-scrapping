import { PageFrame } from '@/components/layout/page-frame';
import { ProfilesTable } from '@/components/profiles/profiles-table';
import { listConnections } from '@/services/connections/connections.service';
import { listProfiles } from '@/services/profiles/profiles.service';
import { serverQuery } from '@/core/query/server-query';

export const metadata = { title: 'Monitoramento' };
export const dynamic = 'force-dynamic';
export default async function MonitoringPage() {
  const [profiles, connections] = await Promise.all([serverQuery('profiles', ['list'], listProfiles),
    serverQuery('connections', ['list'], listConnections).catch(() => undefined)]);
  return <PageFrame heading={<div className="home-topbar-heading"><h1>Monitoramento</h1><p>Acompanhe os perfis de outras contas que você monitora.</p></div>}>
    <div className="shell profilesShell"><ProfilesTable connections={connections} profiles={profiles} readOnly={process.env.API_READ_ONLY === 'true'} /></div>
  </PageFrame>;
}
