'use client';
import { useAppQuery } from '@/core/query/use-app-query';
import { useOperationError } from '@/components/layout/use-operation-error';
import { readProfileAudience } from '@/services/profiles/profiles.actions';

export const useAudienceData = (username: string, from: string, to: string, source = 'local') => {
  const query = useAppQuery('profiles', ['audience', username, from, to, source], async () => ({
    ...await readProfileAudience(username, from, to), cacheScope: source,
  }));
  const error = query.error?.message || null;
  useOperationError(error);
  return { data: query.data ?? null, error: query.data ? null : error };
};
