'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Post } from '@/services/profiles/profiles.types';
import { isDisplayablePost } from './displayable-post';
import { PostCard } from './post-card';
import { GridIcon, PostIcon, ReelIcon } from './post-icons';
import { PostModal } from './post-modal';

type Tab = 'all' | 'post' | 'reel';

export const PostTabs = ({ posts, profile, avatarUrl }: { posts: Post[]; profile: string; avatarUrl?: string | null }) => {
  const [tab, setTab] = useState<Tab>('all');
  const [visible, setVisible] = useState(60);
  const [selected, setSelected] = useState<string | null>(null);
  const loadSentinel = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setSelected(null), []);
  const displayable = posts.filter(isDisplayablePost);
  const filtered = displayable.filter(post => tab === 'all' || post.type === tab);
  const published = (post: Post) => Date.parse(post.media?.publishedAt || post.preview?.publishedAt || post.firstSeen) || 0;
  const sorted = filtered.sort((a, b) => published(b) - published(a));
  useEffect(() => {
    const sentinel = loadSentinel.current;
    if (!sentinel || visible >= sorted.length) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      setVisible(count => Math.min(count + 60, sorted.length));
    }, { rootMargin: '500px 0px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [tab, visible, sorted.length]);
  const tabs: Array<{ id: Tab; label: string; icon: ReactNode }> = [
    { id: 'all', label: 'Todas', icon: <GridIcon /> }, { id: 'post', label: 'Posts', icon: <PostIcon /> },
    { id: 'reel', label: 'Reels', icon: <ReelIcon /> },
  ];
  return <><div className="postTabs" role="tablist" aria-label="Tipo de publicação">{tabs.map(item =>
    <button key={item.id} type="button" role="tab" aria-selected={tab === item.id}
      className={tab === item.id ? 'active' : ''} onClick={() => { setTab(item.id); setVisible(60); }}>
      <span aria-hidden="true">{item.icon}</span> {item.label} <small>{item.id === 'all' ? displayable.length : displayable.filter(post => post.type === item.id).length}</small>
    </button>)}</div>
    {sorted.length > 0 && <div className="postsGrid">{sorted.slice(0, visible).map(post => <PostCard key={post.shortcode} post={post} profile={profile} onOpen={setSelected} />)}</div>}
    {sorted.length > visible && <div ref={loadSentinel} className="postLoadSentinel" aria-hidden="true" />}
    {filtered.length === 0 && <p className="empty">Nenhuma publicação nesta aba.</p>}
    {selected && <PostModal shortcode={selected} avatarUrl={avatarUrl} onClose={close} />}
  </>;
};
