'use client';
import { useAppQuery } from '@/core/query/use-app-query';
import { fetchConnectedInsights } from '@/services/connections/connections.client';
import { useOperationError } from '@/components/layout/use-operation-error';
export function useConnectedInsights(username: string, from: string, to: string) {
  const options = { staleTime: 0, retry: 3, retryDelay: (attempt: number) => (attempt + 1) * 1000, refetchOnMount: 'always' as const, refetchOnWindowFocus: true };
  const totals = useAppQuery('profiles', ['connected-insights', username, from, to, 'totals'], () => fetchConnectedInsights(username, from, to, 'totals'), options);
  const reach = useAppQuery('profiles', ['connected-insights', username, from, to, 'reach'], () => fetchConnectedInsights(username, from, to, 'reach'), options);
  const growth = useAppQuery('profiles', ['connected-insights', username, from, to, 'growth'], () => fetchConnectedInsights(username, from, to, 'growth'), options);
  useOperationError(totals.error?.message); useOperationError(reach.error?.message); useOperationError(growth.error?.message);
  return { totals, reach, growth };
}
