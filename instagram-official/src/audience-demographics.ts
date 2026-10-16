export type Audience = 'engaged' | 'followers';
export type DemographicTimeframe = 'this_week' | 'this_month';
export const demographicBreakdowns = ['city', 'country', 'age', 'gender'] as const;
export type DemographicBreakdown = typeof demographicBreakdowns[number];
export type Segment = { label: string; value: number };
export type DemographicResponse = { data?: Array<{ name?: string; total_value?: { breakdowns?: Array<{
  dimension_keys?: string[]; results?: Array<{ dimension_values?: string[]; value?: unknown }>;
}> } }> };
export type AudienceDemographics = { audience: Audience; timeframe: DemographicTimeframe; fetchedAt: string;
  status: 'available' | 'permission_required' | 'unavailable'; segments: Record<DemographicBreakdown, Segment[]> };
export function demographicParameters(audience: string, timeframe: string) {
  if (!['engaged', 'followers'].includes(audience) || !['this_week', 'this_month'].includes(timeframe)) return null;
  return { audience: audience as Audience, timeframe: timeframe as DemographicTimeframe,
    metric: audience === 'engaged' ? 'engaged_audience_demographics' : 'follower_demographics' };
}
export function mapDemographicSegments(response: DemographicResponse, metric: string, dimension: DemographicBreakdown): Segment[] {
  const segments = new Map<string, number>();
  for (const breakdown of response.data?.find(item => item.name === metric)?.total_value?.breakdowns || []) {
    const index = breakdown.dimension_keys?.indexOf(dimension) ?? -1;
    if (index < 0) continue;
    for (const result of breakdown.results || []) {
      const label = result.dimension_values?.[index];
      if (typeof label === 'string' && label.trim() && typeof result.value === 'number' && Number.isFinite(result.value) && result.value >= 0)
        segments.set(label, result.value);
    }
  }
  return [...segments].map(([label, value]) => ({ label, value })).sort((left, right) => right.value - left.value);
}
