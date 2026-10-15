'use client';

import { useCallback, useMemo, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { Post, PostPagination, PostType } from '@/services/profiles/profiles.types';
import { isDisplayablePost } from './displayable-post';
import { PostCard } from './post-card';
import { GridIcon, PostIcon, ReelIcon } from './post-icons';
import { PostModal } from './post-modal';
import { useProfilePosts } from './use-profile-posts';

type Props = { posts: Post[]; profile: string; avatarUrl?: string | null;
  pagination?: PostPagination; counts?: Record<PostType, number>; type?: PostType };

export function PostTabs({ posts, profile, avatarUrl, pagination, counts, type = 'all' }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<string | null>(null);
  const close = useCallback(() => setSelected(null), []);
  const displayable = useMemo(() => posts.filter(isDisplayablePost), [posts]);
  const totals = counts ?? { all: displayable.length,
    post: displayable.filter(post => post.type === 'post').length,
    reel: displayable.filter(post => post.type === 'reel').length };
  const sorted = useMemo(() => {
    const published = (post: Post) => Date.parse(post.media?.publishedAt || post.preview?.publishedAt || post.firstSeen) || 0;
    return displayable.filter(post => type === 'all' || post.type === type).sort((a, b) => published(b) - published(a));
  }, [displayable, type]);
  const items = useProfilePosts(profile, type, sorted, pagination, pagination?.total ?? totals[type], totals);
  const navigate = (targetType: PostType) => {
    if (targetType === type) return;
    setSelected(null);
    startTransition(() => router.push(`/profiles/${encodeURIComponent(profile)}?type=${targetType}`, { scroll: false }));
  };
  const tabs: Array<{ id: PostType; label: string; icon: ReactNode }> = [
    { id: 'all', label: 'Todas', icon: <GridIcon /> }, { id: 'post', label: 'Posts', icon: <PostIcon /> },
    { id: 'reel', label: 'Reels', icon: <ReelIcon /> },
  ];
  return <div aria-busy={pending || items.loading}>
    <div className="postTabs" role="tablist" aria-label="Tipo de publicação">{tabs.map(item =>
      <button key={item.id} type="button" role="tab" aria-selected={type === item.id} disabled={pending}
        className={type === item.id ? 'active' : ''} onClick={() => navigate(item.id)}>
        <span aria-hidden="true">{item.icon}</span> {item.label} <small>{totals[item.id]}</small>
      </button>)}</div>
    {items.posts.length > 0 ? <div className="postsGrid mt-4">{items.posts.map(post =>
      <PostCard key={post.shortcode} post={post} profile={profile} onOpen={setSelected} />)}</div>
      : <p className="empty">Nenhuma publicação disponível.</p>}
    {items.hasMore && <div ref={items.sentinel} className="h-px" aria-hidden="true" />}
    {items.loading && <div className="postsGrid mt-4" role="status" aria-label="Carregando publicações">
      {Array.from({ length: 5 }, (_, index) => <div key={index} className="h-80 animate-pulse rounded-lg bg-[var(--surface)]" aria-hidden="true" />)}
    </div>}
    {selected && <PostModal shortcode={selected} avatarUrl={avatarUrl} onClose={close} />}
  </div>;
}
