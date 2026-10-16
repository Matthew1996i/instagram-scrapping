import { ConnectedProfileView } from '@/components/profiles/connected-profile-view';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Perfil conectado' };
export default async function ConnectedProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  return <ConnectedProfileView username={username} />;
}
