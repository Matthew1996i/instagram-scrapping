'use client';
import { createContext, useContext, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from './query-client';

const ScopeContext = createContext('guest');
export const useQueryScope = () => useContext(ScopeContext);
export const QueryProvider = ({ children, scope }: { children: React.ReactNode; scope: string }) => {
  const [client] = useState(createQueryClient);
  return <ScopeContext.Provider value={scope}><QueryClientProvider client={client}>{children}</QueryClientProvider></ScopeContext.Provider>;
};
