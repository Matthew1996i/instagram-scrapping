'use client';
import { useOperationError } from '@/components/layout/use-operation-error';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Post, PostPagination, PostType } from '@/services/profiles/profiles.types';
import { readProfilePosts } from '@/services/profiles/profiles.actions';

const published = (post: Post) => Date.parse(post.media?.publishedAt || post.preview?.publishedAt || post.firstSeen) || 0;
function mergePosts(previous: Post[], fresh: Post[]) {
  const unique = new Map(previous.map(post => [post.shortcode, post]));
  for (const post of fresh) unique.set(post.shortcode, post);
  return [...unique.values()].sort((left, right) => published(right) - published(left));
}

export function useProfilePosts(profile: string, type: PostType, initialPosts: Post[],
  pagination: PostPagination | undefined, initialTotal: number) {
  const [posts, setPosts] = useState(() => initialPosts.slice(0, 20));
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  useOperationError(failed, 'Não foi possível carregar as publicações.');
  const nextPage = useRef(2);
  const busy = useRef(false);
  const mounted = useRef(true);
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    setTotal(initialTotal);
    setPosts(previous => initialTotal === 0 ? [] : mergePosts(previous, initialPosts.slice(0, 20)));
  }, [initialPosts, initialTotal]);
  const hasMore = posts.length < total && nextPage.current <= Math.ceil(total / 20);
  const load = useCallback(async () => {
    if (busy.current || !hasMore || failed) return;
    busy.current = true; setLoading(true);
    try {
      if (!pagination) {
        setPosts(initialPosts.slice(0, nextPage.current * 20));
      } else {
        const result = await readProfilePosts(profile, nextPage.current, type);
        if (!mounted.current) return;
        setPosts(previous => mergePosts(previous, result.posts));
        setTotal(result.pagination.total);
        if (!result.pagination.hasNext) setTotal(previous => Math.min(previous, nextPage.current * 20));
      }
      nextPage.current += 1;
    } catch { if (mounted.current) setFailed(true); }
    finally { busy.current = false; if (mounted.current) setLoading(false); }
  }, [failed, hasMore, initialPosts, pagination, profile, type]);
  useEffect(() => {
    const target = sentinel.current;
    if (!target || !hasMore || loading || failed) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void load();
    }, { rootMargin: '500px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [failed, hasMore, load, loading, retry]);
  useEffect(() => {
    if (!failed) return;
    const timer = window.setTimeout(() => { setFailed(false); setRetry(value => value + 1); }, 5000);
    return () => window.clearTimeout(timer);
  }, [failed]);
  return { posts, loading, sentinel, hasMore };
}
