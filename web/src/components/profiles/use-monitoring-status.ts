'use client';
import { useAppQuery } from '@/core/query/use-app-query';
import { readMonitoringStatus } from '@/services/connections/connections.actions';
export function useMonitoringStatus(enabled = true) {
  return useAppQuery('connections', ['monitoring-status'], readMonitoringStatus, { enabled, staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: true });
}
