import { QueryClient } from '@tanstack/react-query';

export const createQueryClient = () => new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, gcTime: 10 * 60_000, retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: false, gcTime: 0 },
  },
});
export type QueryDomain = 'profiles' | 'brand' | 'posts' | 'workspaces' | 'account' | 'auth' | 'settings' | 'connections';
export const queryKeys = {
  domain: (scope: string, domain: QueryDomain) => [scope, domain] as const,
  resource: (scope: string, domain: QueryDomain, parts: readonly unknown[]) => [scope, domain, ...parts] as const,
};
export const invalidateDomains = async (client: QueryClient, scope: string, domains: readonly QueryDomain[]) => {
  await Promise.all(domains.map(domain => client.invalidateQueries({ queryKey: queryKeys.domain(scope, domain) })));
};
export const checkedActionResult = <Result,>(result: Result): Result => {
  if (result && typeof result === 'object' && 'error' in result && typeof result.error === 'string' && result.error)
    throw new Error(result.error);
  return result;
};
