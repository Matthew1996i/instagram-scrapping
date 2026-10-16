import type { ConnectedProfileDetails, AccountInsights } from './connections.types';
import type { AudienceDemographics } from './demographics.types';
const read = async <Result,>(resource: string, parameters: Record<string, string>, signal?: AbortSignal): Promise<Result> => {
  const response = await fetch(`/api/connected-metrics?${new URLSearchParams({ resource, ...parameters })}`, { cache: 'no-store', signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(typeof body.message === 'string' ? body.message : 'Não foi possível consultar as métricas.');
  }
  return response.json() as Promise<Result>;
};
export const fetchConnectedProfile = (username: string) => read<ConnectedProfileDetails>('profile', { username });
export const fetchConnectedInsights = (username: string, from: string, to: string, section: 'totals' | 'reach' | 'growth') =>
  read<AccountInsights>('insights', { username, from, to, section });
export const fetchConnectedDemographics = (username: string, audience: 'engaged' | 'followers', timeframe: 'this_week' | 'this_month') =>
  read<AudienceDemographics>('demographics', { username, audience, timeframe });
export const fetchConnectedStories = (username: string, from: string, to: string) => read<import('./stories.types').ConnectedStories>('stories', { username, from, to });

export async function fetchSavedConnections(): Promise<import('./connections.types').ConnectionsResult> {
  const response = await fetch('/api/instagram-connections', { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error('Não foi possível carregar suas contas salvas.');
  return response.json();
}
export const fetchConnectedComments = (username: string, from: string, to: string) => read<import('./comments.types').ConnectedComments>('comments', { username, from, to });
export const fetchCommentSentiment = (username: string, from: string, to: string) => read<import('./comments.types').CommentSentiment>('comment-sentiment', { username, from, to });
