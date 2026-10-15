import 'server-only';
import { cache } from 'react';
import { QueryClient } from '@tanstack/react-query';
import type { QueryDomain } from './query-client';

// React's server cache creates one client per render/request, never one per process.
const serverClient = cache(() => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false } } }));
export const serverQuery = <Data,>(domain: QueryDomain, parts: readonly unknown[], queryFn: () => Promise<Data>) =>
  serverClient().fetchQuery({ queryKey: ['server', domain, ...parts], queryFn });
