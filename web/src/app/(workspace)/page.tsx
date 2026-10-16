import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { ConnectedProfilesTable } from '@/components/profiles/connected-profiles-table';
import { listConnectedProfiles } from '@/services/connections/connections.service';
import type { ConnectedProfile } from '@/services/connections/connections.types';
import { unstable_rethrow } from 'next/navigation';
import { serverQuery } from '@/core/query/server-query';

export const metadata = { title: 'Seus perfis' };

export const dynamic = 'force-dynamic';

export default async function Home() {
  let profiles: ConnectedProfile[] = [], initialError: string | undefined;
  try { profiles = await serverQuery('profiles', ['connected'], listConnectedProfiles); }
  catch (error) { unstable_rethrow(error); initialError = error instanceof Error ? error.message : 'Não foi possível carregar os perfis conectados.'; }
  const heading = <div className="home-topbar-heading"><h1>Seus perfis</h1>
      <p>Acompanhe as contas autorizadas na integração do Instagram.</p>
    </div>;
  return <AppShell heading={heading}><div className="shell profilesShell">
    <ConnectedProfilesTable profiles={profiles} initialError={initialError} />
  </div></AppShell>;
}
