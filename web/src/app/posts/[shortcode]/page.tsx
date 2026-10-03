import Link from 'next/link';
import { notFound } from 'next/navigation';
import { isDisplayablePost } from '@/components/posts/displayable-post';
import { PostViewer } from '@/components/posts/post-viewer';
import { getPost, getProfile } from '@/services/profiles/profiles.service';

export const dynamic = 'force-dynamic';

export default async function PostPage({ params, searchParams }: { params: Promise<{ shortcode: string }>;
  searchParams: Promise<{ profile?: string }> }) {
  const { shortcode } = await params;
  const profile = (await searchParams).profile;
  const post = await getPost(shortcode).catch(() => null);
  if (!post) notFound();
  const registered = profile && /^[A-Za-z0-9._]{1,30}$/.test(profile) ? await getProfile(profile).catch(() => null) : null;
  return <div className="postPage">{registered && <div className="postBackdrop" aria-hidden="true"><div className="postBackdropGrid">{registered.posts.filter(isDisplayablePost).slice(0, 30).map(item =>
    <img key={item.shortcode} src={item.media!.imageUrl!} alt="" />)}</div></div>}
    <Link href={registered ? `/profiles/${profile}` : post.author?.username ? `/profiles/${post.author.username}` : '/'} className="postClose" aria-label="Voltar">×</Link>
    <PostViewer post={post} avatarUrl={registered?.snapshot?.imageUrl} />
  </div>;
}
