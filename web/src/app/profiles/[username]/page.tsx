import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JevAnalysis } from '@/components/analysis/jev-analysis';
import { MetricsTimeline } from '@/components/metrics/metrics-timeline';
import { PostTabs } from '@/components/posts/post-tabs';
import { OpenInstagramProfile } from '@/components/profiles/open-instagram-profile';
import { getProfile } from '@/services/profiles/profiles.service';
import { date, number } from '@/shared/format';
export const dynamic = 'force-dynamic';

export default async function ProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  const detail = await getProfile(username).catch(() => null);
  if (!detail) notFound();
  const latest = detail.history[0];
  const snapshot = detail.snapshot;
  const profileName = snapshot?.fullName || (snapshot?.title && snapshot.title !== 'Instagram'
    ? snapshot.title.replace(/\s*\(@[^)]*\).*$/, '').replace(/\s*[•|].*$/, '').trim()
    : snapshot?.description?.match(/from (.+?) \(@/i)?.[1] || '');
  const reportedPosts = latest?.posts ?? snapshot?.counts?.posts ??
    (Number(snapshot?.description?.match(/([\d.,]+)\s+Posts\b/i)?.[1].replace(/\D/g, '')) || null);
  return <div className="shell profileShell"><Link href="/" className="back">← Todos os perfis</Link><header className="profileHero"><OpenInstagramProfile username={username} label={`Abrir perfil de ${username} no Instagram`} className="avatar large profileOpen">{snapshot?.imageUrl ? <img src={`/api/profiles/${encodeURIComponent(username)}/avatar`} alt={`Foto de @${username}`} /> : '@'}</OpenInstagramProfile><div className="profileIdentity"><div className="profileHandle"><h1><OpenInstagramProfile username={username} label={`Abrir perfil de ${username} no Instagram`} className="profileOpen profileOpenName">{username}</OpenInstagramProfile></h1>{snapshot?.isVerified && <span className="verified" title="Conta verificada">✓</span>}</div><div className="profileCounts"><span><strong>{number(reportedPosts)}</strong> publicações</span><span><strong>{number(latest?.followers ?? snapshot?.counts?.followers)}</strong> seguidores</span><span><strong>{number(latest?.following ?? snapshot?.counts?.following)}</strong> seguindo</span></div>{profileName && <strong className="profileName">{profileName}</strong>}{snapshot?.category && <span className="profileCategory">{snapshot.category}</span>}{snapshot?.biography && <p className="profileBio">{snapshot.biography}</p>}{snapshot?.externalUrl && <a className="profileLink" href={snapshot.externalUrl} target="_blank" rel="noreferrer">{snapshot.externalUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a>}<div className="profileActions">{snapshot?.fetchedAt && <small>Atualizado em {date(snapshot.fetchedAt)}</small>}</div></div></header>
    <div className="profileLayout"><aside className="profileSidebar"><JevAnalysis analysis={detail.analysis} username={username} /></aside><div className="profileContent">
    <section className="section"><div className="sectionHead"><h2>Evolução</h2></div><MetricsTimeline history={detail.history} /></section>
    <section className="section postsSection"><div className="sectionHead"><h2>Publicações</h2></div><PostTabs posts={detail.posts} profile={username} avatarUrl={snapshot?.imageUrl} /></section></div></div></div>;
}
