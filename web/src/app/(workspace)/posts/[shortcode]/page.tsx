import { redirect } from 'next/navigation';
import { getPost } from '@/services/profiles/profiles.service';
import { serverQuery } from '@/core/query/server-query';

export const dynamic = 'force-dynamic';
export default async function PostPage({ params, searchParams }: {
  params: Promise<{ shortcode: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { shortcode } = await params;
  const search = await searchParams;
  const post = await serverQuery('posts', ['detail', shortcode], () => getPost(shortcode)).catch(() => null);
  const profile = typeof search.profile === 'string' ? search.profile : post?.author?.username;
  const query = new URLSearchParams();
  for (const key of ['from', 'to']) if (typeof search[key] === 'string') query.set(key, search[key]);
  redirect(profile && /^[A-Za-z0-9._]{1,30}$/.test(profile) ? `/profiles/${encodeURIComponent(profile)}?${query}` : '/');
}
