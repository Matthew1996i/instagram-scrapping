'use client';
import { Skeleton } from 'antd';
import { useAppQuery } from '@/core/query/use-app-query';
import { useOperationError } from '@/components/layout/use-operation-error';
import { fetchConnectedProfile } from '@/services/connections/connections.client';
import type { ConnectedProfileDetails } from '@/services/connections/connections.types';
import { MetaProfileDashboard } from '@/components/metrics/meta-profile-dashboard';
import { PageFrame } from '@/components/layout/page-frame';
import { ProfileAvatar } from './profile-avatar';
export function ConnectedProfileView({ username }: { username: string }) {
  const query = useAppQuery('profiles', ['connected', username], () => fetchConnectedProfile(username), {
    staleTime: 0, retry: 3, retryDelay: (attempt: number) => (attempt + 1) * 1000, refetchOnMount: 'always', refetchOnWindowFocus: true,
  });
  useOperationError(query.error?.message);
  const placeholder: ConnectedProfileDetails = { username, name: 'Perfil do Instagram', biography: '', imageUrl: null,
    followers: null, following: null, posts: null, fetchedAt: '', publications: [] };
  const profile = !query.isError && query.data ? query.data : placeholder;
  return <PageFrame heading={<div className="profile-topbar-heading"><span className="avatar">{query.isPending ? <Skeleton.Avatar active size={36} shape="circle" /> : <ProfileAvatar src={profile.imageUrl} name={profile.name} />}</span><div className="profileIdentity"><div className="profileHandle"><h1>{query.isPending ? <Skeleton.Input active size="small" style={{ width: 150, height: 20 }} /> : profile.name !== username ? profile.name : 'Perfil do Instagram'}</h1></div><span>{query.isPending ? <Skeleton.Input active size="small" style={{ width: 110, height: 12 }} /> : `@${username}`}</span></div></div>}>
    <div className="shell profileShell profile-dashboard"><div className="profileContent"><section aria-label="Métricas da conta no Instagram">
      <MetaProfileDashboard profile={profile} loadingProfile={query.isPending} />
    </section></div></div>
  </PageFrame>;
}
