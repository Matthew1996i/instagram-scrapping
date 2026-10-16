'use client';
import { useEffect, useState } from 'react';
import { useAppQuery } from '@/core/query/use-app-query';
import { readProfilePreview } from '@/services/connections/connections.actions';

export const normalizeProfileHandle = (value: string) => value.trim().replace(/^@/, '').toLowerCase();
export const useProfilePreview = (input: string) => {
  const username = normalizeProfileHandle(input), [debounced, setDebounced] = useState('');
  const valid = /^[a-z0-9._]{1,30}$/.test(username);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(valid ? username : ''), 500);
    return () => clearTimeout(timer);
  }, [username, valid]);
  const query = useAppQuery('profiles', ['preview', debounced], () => readProfilePreview(debounced), {
    enabled: !!debounced && debounced === username && valid, staleTime: 60_000, retry: false,
  });
  return { username, valid, query, waiting: valid && username !== debounced,
    preview: debounced === username && query.data?.username.toLowerCase() === username ? query.data : undefined };
};
