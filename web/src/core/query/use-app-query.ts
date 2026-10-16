'use client';
import { useQuery, useMutation, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { useQueryScope } from './query-provider';
import { checkedActionResult, invalidateDomains, queryKeys, type QueryDomain } from './query-client';

export const useAppQuery = <Data,>(domain: QueryDomain, parts: readonly unknown[], queryFn: () => Promise<Data>,
  options: Omit<UseQueryOptions<Data, Error>, 'queryKey' | 'queryFn'> = {}) => {
  const scope = useQueryScope();
  return useQuery({ ...options, queryKey: queryKeys.resource(scope, domain, parts), queryFn: () => queryFn() });
};
export const useAppMutation = <Result, Variables = void>(domain: QueryDomain, mutationFn: (variables: Variables) => Promise<Result>,
  invalidates: readonly QueryDomain[] = [domain]) => {
  const client = useQueryClient(), scope = useQueryScope();
  return useMutation({
    mutationKey: queryKeys.domain(scope, domain),
    mutationFn: async (variables: Variables) => checkedActionResult(await mutationFn(variables)),
    onSuccess: () => invalidateDomains(client, scope, invalidates),
  });
};
export const useInvalidateQueries = () => {
  const client = useQueryClient(), scope = useQueryScope();
  return (domains: readonly QueryDomain[]) => invalidateDomains(client, scope, domains);
};
export const useSessionMutation = <Result, Variables = void>(domain: QueryDomain, mutationFn: (variables: Variables) => Promise<Result>) => {
  const client = useQueryClient();
  return useMutation({ mutationKey: [domain, 'session'], mutationFn: async (variables: Variables) => checkedActionResult(await mutationFn(variables)),
    onSuccess: async () => { await client.cancelQueries(); client.clear(); },
  });
};
