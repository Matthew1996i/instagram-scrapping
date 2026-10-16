export type FollowerGrowth = { follows: number | null; unfollows: number | null; net: number | null };
export type GrowthResponse = { data?: Array<{ name?: string; total_value?: {
  breakdowns?: Array<{ dimension_keys?: string[]; results?: Array<{ dimension_values?: string[]; value?: unknown }> }>;
} }> };
export function mapFollowerGrowth(response: GrowthResponse): FollowerGrowth {
  const growth: FollowerGrowth = { follows: null, unfollows: null, net: null };
  const metric = response.data?.find(item => item.name === 'follows_and_unfollows');
  for (const breakdown of metric?.total_value?.breakdowns || []) {
    const index = breakdown.dimension_keys?.indexOf('follow_type') ?? -1;
    if (index < 0) continue;
    for (const result of breakdown.results || []) {
      if (typeof result.value !== 'number' || !Number.isFinite(result.value) || result.value < 0) continue;
      const dimension = result.dimension_values?.[index];
      if (dimension === 'FOLLOWER' || dimension === 'FOLLOW') growth.follows = result.value;
      if (dimension === 'NON_FOLLOWER' || dimension === 'UNFOLLOW') growth.unfollows = result.value;
    }
  }
  if (growth.follows !== null && growth.unfollows !== null) growth.net = growth.follows - growth.unfollows;
  return growth;
}
