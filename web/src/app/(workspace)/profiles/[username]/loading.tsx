import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { DashboardSkeleton } from '@/components/metrics/dashboard-skeleton';
import { PageHeaderFilters } from '@/components/layout/page-header-filters';
export default function ProfileLoading() {
  const heading = <div className="profile-topbar-heading" aria-hidden="true"><span className="avatar skeleton-cell" /><div className="skeleton-cell" style={{ width: 220, height: 18, borderRadius: 4 }} /></div>;
  return <AppShell heading={heading}><div className="shell profileShell profile-dashboard">
    <PageHeaderFilters><div className="periodControls" aria-hidden="true"><span className="skeleton-cell" style={{ width: 100, height: 18, borderRadius: 4 }} /><span className="skeleton-cell" style={{ width: 280, height: 34, borderRadius: 8 }} /></div></PageHeaderFilters>
    <DashboardSkeleton />
  </div></AppShell>;
}
