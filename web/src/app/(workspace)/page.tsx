import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { ProfilesTable } from '@/components/profiles/profiles-table';
import { listProfiles } from '@/services/profiles/profiles.service';
import { serverQuery } from '@/core/query/server-query';

export const metadata = { title: 'Seus perfis' };

export const dynamic = 'force-dynamic';

export default async function Home() {
  const profiles = await serverQuery('profiles', ['list'], listProfiles);
  const heading = <div className="home-topbar-heading"><h1>Seus perfis</h1>
      <p>Acompanhe a evolução de cada perfil em um só lugar.</p>
    </div>;
  return <AppShell heading={heading}><div className="shell profilesShell">
    <ProfilesTable profiles={profiles} readOnly={process.env.API_READ_ONLY === 'true'} />
  </div></AppShell>;
}
