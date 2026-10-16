import type { ConnectedStory, StoryMetrics } from '@/services/connections/stories.types';
export function summarizeStories(stories: ConnectedStory[]) {
  const total = (metric: keyof StoryMetrics) => stories.length && stories.every(story => story.metrics[metric] !== null)
    ? stories.reduce((sum, story) => sum + story.metrics[metric]!, 0) : null;
  const views = total('views');
  return { count: stories.length, views, averageViews: views === null || !stories.length ? null : views / stories.length,
    exits: total('exits'), replies: total('replies'), back: total('back'), forward: total('forward'), reach: total('reach') };
}
