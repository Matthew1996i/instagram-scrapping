import { redirect } from 'next/navigation';
import { PageFrame } from '@/components/layout/page-frame';
import { BrandConfigurationsManager } from '@/components/brand/brand-configurations-manager';
import { authContext } from '@/services/workspaces/workspaces.service';
import { canViewBrand } from '@/services/workspaces/workspaces.types';
import { listBrandConfigurations } from '@/services/brand/brand.service';
import { listProfiles } from '@/services/profiles/profiles.service';
import { serverQuery } from '@/core/query/server-query';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Perfis de análise' };
export default async function Page() {
  const context = await serverQuery('account', ['context'], async () => await authContext() ?? null);
  if (!canViewBrand(context?.workspace)) redirect('/');
  const [configurations, profiles] = await Promise.all([serverQuery('brand', ['configurations'], listBrandConfigurations), serverQuery('profiles', ['list'], listProfiles)]);
  return <PageFrame heading={<div className="home-topbar-heading"><h1>Perfis de análise</h1><p>Organize os agrupamentos de perfis usados nas análises da sua marca.</p></div>}>
    <BrandConfigurationsManager initialConfigurations={configurations} profiles={profiles} />
  </PageFrame>;
}
