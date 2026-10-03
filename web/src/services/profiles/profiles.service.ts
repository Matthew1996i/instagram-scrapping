import { api } from '@/core/api/client';
import type { Analysis, ProfileDetail, Registration, StoredPost, StoredPostRaw } from './profiles.types';

export const listProfiles = () => api<Registration[]>('/registered-profiles');
export const getProfile = (username: string) => api<ProfileDetail>(`/registered-profiles/${encodeURIComponent(username)}`);
export const getPost = async (shortcode: string): Promise<StoredPost> => {
  const raw = await api<StoredPostRaw>(`/stored/posts/${encodeURIComponent(shortcode)}`);
  return { shortcode: raw.shortcode, type: raw.type, url: raw.url, firstSeen: raw.first_seen,
    isDeleted: raw.is_deleted, deletedAt: raw.deleted_at,
    preview: raw.preview ?? null,
    media: { title: raw.title, caption: raw.caption, imageUrl: raw.image_url,
      publishedAt: raw.published_at, metrics: raw.metrics ?? undefined },
    comments: raw.comments, likes: raw.likes, metricsHistory: raw.metricsHistory,
    author: raw.author, videoUrl: raw.video_url, assets: raw.assets,
    coverage: null };
};
export const saveProfile = (value: { username: string; enabled: boolean }) =>
  api<Registration>('/registered-profiles', { method: 'POST', body: JSON.stringify({ ...value, source: 'instagram' }) });
export const removeProfile = (username: string) =>
  api<{ removed: boolean }>(`/registered-profiles/${encodeURIComponent(username)}`, { method: 'DELETE' });
export const requestAnalysis = (username: string) =>
  api<{ id: string; state: string }>(`/registered-profiles/${encodeURIComponent(username)}/analyze`, { method: 'POST' });
export const getAnalysis = (username: string) =>
  api<Analysis | null>(`/registered-profiles/${encodeURIComponent(username)}/analysis`);
export const getJob = (id: string) =>
  api<{ state: 'queued' | 'running' | 'completed' | 'failed' }>(`/jobs/${encodeURIComponent(id)}`);
