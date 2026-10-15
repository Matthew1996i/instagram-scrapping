'use client';
import type { Dayjs } from 'dayjs';
import { useAppQuery } from '@/core/query/use-app-query';
import { useOperationError } from '@/components/layout/use-operation-error';
import { previousAnalysisRange } from '@/shared/analysis-range';
import { readBrandPeriods } from '@/services/brand/brand.actions';
import type { Brand } from '@/services/brand/brand.types';

export const useBrandData = (brand: Brand | null, range: [Dayjs, Dayjs], unit: string, source: string) => {
  const [from, to] = range, previous = previousAnalysisRange(from, to);
  const query = useAppQuery('brand', ['periods', source, brand?.configurationId || 'legacy', brand?.name, brand?.usernames, from.toISOString(), to.toISOString(), unit],
    () => readBrandPeriods(from.toISOString(), to.toISOString(), previous[0].toISOString(), previous[1].toISOString(), unit, brand?.configurationId || 'legacy'), {
      enabled: !!brand,
      staleTime: query => query.state.data?.current.analysis?.status === 'completed' && query.state.data.current.analysis.topicsStatus !== 'failed' ? 300_000 : 60_000,
    });
  const error = query.error?.message;
  useOperationError(error);
  return { data: query.data, error: query.data ? undefined : error };
};
