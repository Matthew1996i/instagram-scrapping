'use client';
import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { BrandSkeleton } from '@/components/brand/brand-skeleton';
import { BrandFilters } from '@/components/brand/brand-filters';
import { PageHeaderFilters } from '@/components/layout/page-header-filters';
import dayjs from '@/shared/dayjs';
export default function BrandLoading() {
  const today = dayjs().tz('America/Sao_Paulo').startOf('day');
  return <AppShell heading={<div className="home-topbar-heading"><h1>Minha marca</h1><p>Percepção, interesse e problemas que precisam da sua atenção.</p></div>}>
    <div className="shell profileShell brandShell"><div className="brand-dashboard">
      <PageHeaderFilters><BrandFilters range={[today.subtract(6, 'day'), today]} unit="" usernames={[]} disabled /></PageHeaderFilters><BrandSkeleton />
    </div></div>
  </AppShell>;
}
