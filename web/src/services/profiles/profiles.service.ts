import { api } from '@/core/api/client';
import type { Analysis, AudienceCell, CellComments, PeriodAnalysis, PostType, ProfileAudience, ProfileDashboard, ProfileDetail, ProfilePostPage, Registration, StoredPost, StoredPostRaw } from './profiles.types';

export const listProfiles = () => api<Registration[]>('/registered-profiles');
export const getProfile = (username: string, page = 1, type: PostType = 'all') =>
  api<ProfileDetail>(`/registered-profiles/${encodeURIComponent(username)}?view=summary&page=${page}&limit=20&type=${type}`);
export const getProfileMetadata = (username: string) =>
  api<ProfileDetail>(`/registered-profiles/${encodeURIComponent(username)}?view=metadata`);
export const getProfilePosts = (username: string, page: number, type: PostType) =>
  api<ProfilePostPage>(`/registered-profiles/${encodeURIComponent(username)}/publications?page=${page}&limit=20&type=${type}`);
export const getPost = async (shortcode: string): Promise<StoredPost> => {
  const raw = await api<StoredPostRaw>(`/stored/posts/${encodeURIComponent(shortcode)}`);
  return { shortcode: raw.shortcode, type: raw.type, url: raw.url, firstSeen: raw.first_seen,
    isDeleted: raw.is_deleted, deletedAt: raw.deleted_at,
    preview: raw.preview ?? null,
    media: { title: raw.title, caption: raw.caption, imageUrl: raw.image_url,
      publishedAt: raw.published_at, metrics: raw.metrics ?? undefined },
    collectionComplete: raw.collectionComplete,
    comments: raw.comments, likes: raw.likes, metricsHistory: raw.metricsHistory,
    author: raw.author, videoUrl: raw.video_url, assets: raw.assets,
    coverage: null };
};
export const saveProfile = (value: { username: string; enabled: boolean }) =>
  api<Registration>('/registered-profiles', { method: 'POST', body: JSON.stringify(value) });
export const removeProfile = (username: string) =>
  api<{ removed: boolean }>(`/registered-profiles/${encodeURIComponent(username)}`, { method: 'DELETE' });
export const requestAnalysis = (username: string) =>
  api<{ id: string; state: string }>(`/registered-profiles/${encodeURIComponent(username)}/analyze`, { method: 'POST' });
export const getAnalysis = (username: string) =>
  api<Analysis | null>(`/registered-profiles/${encodeURIComponent(username)}/analysis`);
export const getJob = (id: string) =>
  api<{ state: 'queued' | 'running' | 'completed' | 'failed' }>(`/jobs/${encodeURIComponent(id)}`);

export const getProfileDashboard = (username: string) =>
  api<ProfileDashboard>(`/registered-profiles/${encodeURIComponent(username)}/dashboard`);

export const getProfileAudience = (username: string, from: string, to: string) =>
  api<ProfileAudience>(`/registered-profiles/${encodeURIComponent(username)}/audience?${new URLSearchParams({ from, to })}`);
const audienceQuery = (from: string, to: string, cell?: AudienceCell) => new URLSearchParams({ from, to, ...(cell ? { day: String(cell.day), hour: String(cell.hour) } : {}) });
export const periodAnalysis = (username: string, from: string, to: string, start: boolean, cell?: AudienceCell) =>
  api<PeriodAnalysis | null>(`/registered-profiles/${encodeURIComponent(username)}/audience/analysis?${audienceQuery(from, to, cell)}`, { method: start ? 'POST' : 'GET' });
export const getCellComments = (username: string, from: string, to: string, cell: AudienceCell, page: number) =>
  api<CellComments>(`/registered-profiles/${encodeURIComponent(username)}/audience/comments?${audienceQuery(from, to, cell)}&page=${page}`);

export const getPublicationPerformance = (username: string, from: string, to: string, allTime = false) => api<import('./profiles.types').PublicationPerformance[]>(`/registered-profiles/${encodeURIComponent(username)}/publications/performance?${new URLSearchParams({ from, to, ...(allTime ? { allTime: 'true' } : {}) })}`);

export const correctProfileUsername = (username: string, handle: string) => api<{ username: string; instagram_username: string }>(`/registered-profiles/${encodeURIComponent(username)}`, { method: 'PATCH', body: JSON.stringify({ username: handle }) });
