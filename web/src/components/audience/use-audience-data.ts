'use client';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { useOperationError } from '@/components/layout/use-operation-error';

import { useEffect, useState } from 'react';
import { readProfileAudience } from '@/services/profiles/profiles.actions';
import type { ProfileAudience } from '@/services/profiles/profiles.types';

const audienceCache = new Map<string, { data: ProfileAudience; cachedAt: number }>();
const freshFor = 60000;

const requests = new Map<string, Promise<ProfileAudience>>();

export const useAudienceData = (username: string, from: string, to: string, source = 'local') => {
  const [result, setResult] = useState<{ key: string; data: ProfileAudience } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useOperationError(error);
  const { context } = useWorkspace();
  const key = `${context?.user.id}:${context?.workspace.id}:${JSON.stringify(context?.workspace.grants)}:${source}:audience-v6:${username}:${from}:${to}`;
  useEffect(() => {
    let disposed = false;
    setError(null);
    const refresh = () => {
      const cached = audienceCache.get(key);
      if (cached && Date.now() - cached.cachedAt < freshFor) return;
      if (!requests.has(key)) {
        const request = readProfileAudience(username, from, to).then(response => {
          const data = { ...response, cacheScope: source };
          if (!audienceCache.has(key) && audienceCache.size >= 50)
            audienceCache.delete(audienceCache.keys().next().value!);
          audienceCache.set(key, { data, cachedAt: Date.now() });
          return data;
        }).finally(() => requests.delete(key));
        requests.set(key, request);
      }
      requests.get(key)!.then(data => {
        if (!disposed) { setResult({ key, data }); setError(null); }
      }).catch(() => {
        if (!disposed) setError('Não foi possível carregar as métricas deste período.');
      });
    };
    refresh();
    return () => {
      disposed = true;
    };
  }, [username, from, to, key, source]);
  const data = result?.key === key ? result.data : audienceCache.get(key)?.data ?? null;
  return { data, error: data ? null : error };
};
