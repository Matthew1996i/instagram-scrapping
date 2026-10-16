export const storyMetricNames = ['views', 'reach', 'replies', 'shares', 'total_interactions', 'profile_visits', 'follows'] as const;
export type StoryMetrics = Record<typeof storyMetricNames[number], number | null> & Record<'forward' | 'back' | 'exits' | 'next', number | null>;
export type StoryMedia = { id: string; media_type?: string; media_url?: string; thumbnail_url?: string; timestamp?: string; caption?: string };
export type StoryResponse = { data?: Array<{ name?: string; values?: Array<{ value?: unknown }>; total_value?: { value?: unknown;
  breakdowns?: Array<{ dimension_keys?: string[]; results?: Array<{ dimension_values?: string[]; value?: unknown }> }> } }> };
export type StoryGraphRead = <Result>(path: string, parameters: Record<string, string>, signal?: AbortSignal) => Promise<Result>;
const numeric = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
export function mapStoryMetrics(response: StoryResponse, navigation: StoryResponse): StoryMetrics {
  const values = Object.fromEntries(storyMetricNames.map(name => { const item = response.data?.find(metric => metric.name === name);
    return [name, numeric(item?.values?.[0]?.value ?? item?.total_value?.value)]; })) as Record<typeof storyMetricNames[number], number | null>;
  const actions: Record<string, number | null> = {};
  for (const breakdown of navigation.data?.find(metric => metric.name === 'navigation')?.total_value?.breakdowns || []) {
    const index = breakdown.dimension_keys?.indexOf('story_navigation_action_type') ?? -1;
    if (index >= 0) for (const result of breakdown.results || []) {
      const key = result.dimension_values?.[index]?.toUpperCase(); if (key) actions[key] = numeric(result.value);
    }
  }
  return { ...values, forward: actions.TAP_FORWARD ?? null, back: actions.TAP_BACK ?? null, exits: actions.TAP_EXIT ?? null, next: actions.SWIPE_FORWARD ?? null };
}
export async function readStories(read: StoryGraphRead, instagramId: string) {
  const listing = await read<{ data?: StoryMedia[]; paging?: { next?: string } }>(`${instagramId}/stories`, {
    fields: 'id,media_type,media_url,thumbnail_url,timestamp,caption', limit: '25',
  });
  const signal = AbortSignal.timeout(15_000), stories: Array<StoryMedia & { metrics: StoryMetrics }> = [];
  const media = (listing.data || []).filter(item => /^\d+$/.test(item.id)).slice(0, 25);
  for (let index = 0; index < media.length; index += 4) {
    const batch = await Promise.all(media.slice(index, index + 4).map(async story => {
      const [metrics, navigation] = signal.aborted ? [{}, {}] : await Promise.all([
        read<StoryResponse>(`${story.id}/insights`, { metric: storyMetricNames.join(',') }, signal).catch(() => ({})),
        read<StoryResponse>(`${story.id}/insights`, { metric: 'navigation', breakdown: 'story_navigation_action_type' }, signal).catch(() => ({})),
      ]);
      return { ...story, metrics: mapStoryMetrics(metrics, navigation) };
    })); stories.push(...batch);
  }
  return { fetchedAt: new Date().toISOString(), hasMore: !!listing.paging?.next, stories };
}
