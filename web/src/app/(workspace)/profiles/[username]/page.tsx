import { PageFrame as AppShell } from '@/components/layout/page-frame';
import { ApiResponseError } from '@/core/api/client';
import { unstable_rethrow } from 'next/navigation';
import { notFound } from 'next/navigation';
import { ProfileMetrics } from '@/components/profiles/profile-metrics';
import { OpenInstagramProfile } from '@/components/profiles/open-instagram-profile';
import { getProfileMetadata } from '@/services/profiles/profiles.service';
import { apiAssetUrl } from '@/shared/image-url';
import { ProfileAvatar } from '@/components/profiles/profile-avatar';
import { EditProfileUsername } from '@/components/profiles/edit-profile-username';
import { VerifiedBadge } from '@/components/profiles/verified-badge';
import { serverQuery } from '@/core/query/server-query';

export const dynamic = 'force-dynamic';

export const generateMetadata = async ({ params }: { params: Promise<{ username: string }> }) => {
  const { username } = await params;
  return { title: `@${username.replace(/^@/, '')}` };
};

export default async function ProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  const detail = await serverQuery('profiles', ['metadata', username], () => getProfileMetadata(username)).catch(error => { unstable_rethrow(error); if (error instanceof ApiResponseError && error.status === 404) return null; throw error; });
  if (!detail) notFound();
  const snapshot = detail.snapshot;
  const handle = detail.registration.instagram_username || username;
  const name = snapshot?.fullName || username;
  const heading = <div className="profile-topbar-heading">
      <OpenInstagramProfile username={handle} label={`Abrir perfil de ${username} no Instagram`} className="avatar profileOpen">
        <ProfileAvatar src={snapshot?.imageUrl ? apiAssetUrl(`/profiles/${encodeURIComponent(username)}/avatar`) : null} name={name} />
      </OpenInstagramProfile>
      <div className="profileIdentity"><div className="profileHandle"><h1>
        <OpenInstagramProfile username={handle} label={`Abrir perfil de ${username} no Instagram`} className="profileOpen profileOpenName">{name}</OpenInstagramProfile>
      </h1>{snapshot?.isVerified && <VerifiedBadge />}</div><EditProfileUsername username={username} handle={handle} /></div>
    </div>;
  return <AppShell heading={heading}><div className="shell profileShell profile-dashboard">
    <div className="profileContent">
      <section aria-label="Evolução da audiência"><ProfileMetrics initialDetail={detail} username={username} source={process.env.API_READ_ONLY === 'true' ? 'production' : 'local'} /></section>
    </div>
  </div></AppShell>;
}
