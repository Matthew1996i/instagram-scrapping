'use client';
import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useQueryScope } from '@/core/query/query-provider';
import { queryKeys } from '@/core/query/query-client';
import { useOperationError } from '@/components/layout/use-operation-error';
import type { Post, PostPagination, PostType } from '@/services/profiles/profiles.types';
import { readProfilePosts } from '@/services/profiles/profiles.actions';

export const useProfilePosts = (profile: string, type: PostType, initialPosts: Post[], pagination: PostPagination | undefined, initialTotal: number, initialCounts?: Record<PostType, number>) => {
  const scope = useQueryScope(), sentinel = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(20);
  const query = useInfiniteQuery({
    queryKey: queryKeys.resource(scope, 'profiles', ['publications', profile, type]),
    queryFn: ({ pageParam }) => readProfilePosts(profile, pageParam, type), initialPageParam: 1,
    getNextPageParam: page => page.pagination.hasNext ? page.pagination.page + 1 : undefined,
    enabled: !!pagination,
    initialData: pagination ? { pages: [{ posts: initialPosts.slice(0, 20), pagination, postCounts: initialCounts ?? { all: initialTotal, post: initialTotal, reel: initialTotal } }], pageParams: [1] } : undefined,
  });
  const posts = pagination ? [...new Map(query.data?.pages.flatMap(page => page.posts).map(post => [post.shortcode, post]) ?? []).values()] : initialPosts.slice(0, visible);
  const hasMore = pagination ? !!query.hasNextPage : visible < initialPosts.length;
  const loading = query.isFetchingNextPage;
  useOperationError(query.error?.message, 'Não foi possível carregar as publicações.');
  useEffect(() => { setVisible(20); }, [profile, type]);
  useEffect(() => {
    const target = sentinel.current;
    if (!target || !hasMore || loading || query.isFetchNextPageError) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        if (pagination) void query.fetchNextPage({ cancelRefetch: false }); else setVisible(previous => previous + 20);
      }
    }, { rootMargin: '500px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, loading, pagination, query.fetchNextPage, query.isFetchNextPageError]);
  return { posts, loading, sentinel, hasMore };
};
