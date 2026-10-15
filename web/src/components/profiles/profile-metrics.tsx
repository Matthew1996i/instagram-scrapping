'use client';
import { useAppQuery } from '@/core/query/use-app-query';
import { readProfileMetadata } from '@/services/profiles/profiles.actions';
import type { ProfileDetail } from '@/services/profiles/profiles.types';
import { MetricsTimeline } from '@/components/metrics/metrics-timeline';
import { useOperationError } from '@/components/layout/use-operation-error';

export const ProfileMetrics = ({ username, initialDetail, source }: { username: string; initialDetail: ProfileDetail; source: string }) => {
  const query = useAppQuery('profiles', ['metadata', username], () => readProfileMetadata(username), { initialData: initialDetail });
  useOperationError(query.error?.message);
  return <MetricsTimeline history={(query.data ?? initialDetail).history} username={username} refreshKey={query.dataUpdatedAt} source={source} />;
};
