import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { BrandDashboard } from '@/components/brand/brand-dashboard';
import { getBrand, listBrandConfigurations } from '@/services/brand/brand.service';
import { listProfiles } from '@/services/profiles/profiles.service';
import { authContext } from '@/services/workspaces/workspaces.service';
import { canViewBrand } from '@/services/workspaces/workspaces.types';
import { redirect } from 'next/navigation';
import { serverQuery } from '@/core/query/server-query';
export const metadata = { title: 'Minha marca' };

export const dynamic = 'force-dynamic';
export default async function BrandPage() {
  const context = await serverQuery('account', ['context'], async () => await authContext() ?? null);
  if (!canViewBrand(context?.workspace)) redirect('/');
  const [brand, profiles, configurations] = await Promise.allSettled([
    serverQuery('brand', ['current'], getBrand), serverQuery('profiles', ['list'], listProfiles), serverQuery('brand', ['configurations'], listBrandConfigurations),
  ]);
  return <AppShell heading={<div className="home-topbar-heading"><h1>Minha marca</h1><p>Percepção, interesse e problemas que precisam da sua atenção.</p></div>}>
    <div className="shell profileShell brandShell"><BrandDashboard initialBrand={brand.status === 'fulfilled' ? brand.value : null} initialConfigurations={configurations.status === 'fulfilled' ? configurations.value : []}
      profiles={profiles.status === 'fulfilled' ? profiles.value : []}
      initialSetupError={brand.status === 'rejected' || configurations.status === 'rejected' ? 'Não foi possível carregar sua marca. Altere o período para consultar novamente.' : undefined}
      source={process.env.API_READ_ONLY === 'true' ? 'production' : 'local'} /></div>
  </AppShell>;
}
