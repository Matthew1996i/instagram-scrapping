import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { BrandDashboard } from '@/components/brand/brand-dashboard';
import { getBrand } from '@/services/brand/brand.service';
import { listProfiles } from '@/services/profiles/profiles.service';
export const metadata = { title: 'Minha marca' };

export const dynamic = 'force-dynamic';
export default async function BrandPage() {
  const [brand, profiles] = await Promise.allSettled([getBrand(), listProfiles()]);
  return <AppShell heading={<div className="home-topbar-heading"><h1>Minha marca</h1><p>Percepção, interesse e problemas que precisam da sua atenção.</p></div>}>
    <div className="shell profileShell brandShell"><BrandDashboard initialBrand={brand.status === 'fulfilled' ? brand.value : null}
      profiles={profiles.status === 'fulfilled' ? profiles.value : []}
      initialSetupError={brand.status === 'rejected' ? 'Não foi possível carregar sua marca. Altere o período para consultar novamente.' : undefined}
      source={process.env.API_READ_ONLY === 'true' ? 'production' : 'local'} /></div>
  </AppShell>;
}
