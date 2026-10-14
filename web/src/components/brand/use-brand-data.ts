'use client';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { useOperationError } from '@/components/layout/use-operation-error';
import { useEffect, useState } from 'react';
import type { Dayjs } from 'dayjs';
import { previousAnalysisRange } from '@/shared/analysis-range';
import { readBrandPeriods } from '@/services/brand/brand.actions';
import type { Brand, BrandPeriods } from '@/services/brand/brand.types';
const cache = new Map<string, { data: BrandPeriods; at: number }>();
const pending = new Map<string, Promise<BrandPeriods>>();
export const useBrandData = (brand: Brand | null, range: [Dayjs, Dayjs], unit: string, source: string) => {
  const [from, to] = range;
  const previous = previousAnalysisRange(from, to);
  const previousFrom = previous[0].toISOString(), previousTo = previous[1].toISOString();
  const { context } = useWorkspace();
  const key = `${context?.user.id}:${context?.workspace.id}:${JSON.stringify(context?.workspace.grants)}:${source}:brand-v2:${brand?.name}:${brand?.usernames.join(',')}:${from.toISOString()}:${to.toISOString()}:${unit}`;
  const [result, setResult] = useState<{ key: string; data?: BrandPeriods; error?: string } | null>(null);
  useEffect(() => {
    if (!brand) return;
    const saved = cache.get(key);
    const analysis = saved?.data.current.analysis;
    const complete = analysis?.status === 'completed' && analysis.topicsStatus !== 'failed';
    if (saved && Date.now() - saved.at < (complete ? 5 * 60000 : 60000)) return;
    let active = true;
    if (!pending.has(key)) pending.set(key, readBrandPeriods(from.toISOString(), to.toISOString(), previousFrom, previousTo, unit));
    pending.get(key)!.then(data => {
      if (cache.size >= 30) cache.delete(cache.keys().next().value!);
      cache.set(key, { data, at: Date.now() }); if (active) setResult({ key, data });
    }).catch(() => { if (active) setResult({ key, error: 'Não foi possível carregar a visão da marca neste período.' }); })
      .finally(() => pending.delete(key));
    return () => { active = false; };
  }, [key, Boolean(brand)]);
  useOperationError(result?.key === key ? result.error : undefined);
  const data = cache.get(key)?.data ?? (result?.key === key ? result.data : undefined);
  return { data, error: data ? undefined : result?.key === key ? result.error : undefined };
};
