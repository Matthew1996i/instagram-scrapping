export type StoryMetrics = Record<'views' | 'reach' | 'replies' | 'shares' | 'total_interactions' | 'profile_visits' | 'follows' | 'forward' | 'back' | 'exits' | 'next', number | null>;
export type ConnectedStory = { id: string; caption: string; type: string | null; publishedAt: string | null; imageUrl: string | null; metrics: StoryMetrics; source: 'live' | 'history'; collectedAt: string };
export type ConnectedStories = { fetchedAt: string; hasMore: boolean; stories: ConnectedStory[] };
