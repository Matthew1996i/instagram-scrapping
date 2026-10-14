'use client';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import dayjs from '@/shared/dayjs';
import type { Dayjs } from 'dayjs';
import { analysisTimezone } from '@/shared/analysis-range';
import { readAnalysisSearch, writeAnalysisSearch } from '@/shared/analysis-search';

export const useAnalysisFilters = (days: number) => {
  const search = useSearchParams();
  const serialized = search.toString();
  const [fallback] = useState<[Dayjs, Dayjs]>(() => {
    const end = dayjs().tz(analysisTimezone).endOf('day');
    return [end.startOf('day').subtract(days - 1, 'day'), end];
  });
  const filters = useMemo(() => readAnalysisSearch(new URLSearchParams(serialized), fallback), [serialized, fallback]);
  const navigate = (range: [Dayjs, Dayjs], unit: string, replace = false) => {
    const query = writeAnalysisSearch(new URLSearchParams(window.location.search), range, unit);
    const url = `${window.location.pathname}?${query}${window.location.hash}`;
    // Native history updates are integrated with Next search params and avoid a
    // new server render or refreshing profile metadata on every filter change.
    if (replace) window.history.replaceState(null, '', url); else window.history.pushState(null, '', url);
  };
  useEffect(() => {
    const query = writeAnalysisSearch(new URLSearchParams(serialized), filters.range, filters.unit).toString();
    if (query !== serialized) navigate(filters.range, filters.unit, true);
  }, [serialized, filters]);
  return { ...filters, setRange: (range: [Dayjs, Dayjs]) => navigate(range, filters.unit),
    setUnit: (unit: string) => navigate(filters.range, unit) };
};
