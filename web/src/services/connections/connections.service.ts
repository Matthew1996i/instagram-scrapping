import { api } from '@/core/api/client';
import type { ConnectionsResult, ProfilePreview, ConnectedProfile, ConnectedProfileDetails, AccountInsights } from './connections.types';
export const listConnections = () => api<ConnectionsResult>('/connections/instagram');
export const authorizeConnection = (id?: string, provider: 'instagram' | 'discovery' = 'instagram') => api<{ authorizationUrl: string }>(id
  ? `/connections/instagram/${encodeURIComponent(id)}/reconnect` : '/connections/instagram/authorize', { method: 'POST', body: JSON.stringify({ provider }) });
export const completeConnection = (body: { code?: string; state: string; error?: string }) =>
  api<{ connected: number; monitoring?: boolean }>('/connections/instagram/callback', { method: 'POST', body: JSON.stringify(body) });
export const disconnectConnection = (id: string) => api<{ disconnected: boolean }>(`/connections/instagram/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const lookupProfile = (username: string) => api<ProfilePreview>(`/instagram-official/lookup?username=${encodeURIComponent(username)}`);

export const listConnectedProfiles = () => api<ConnectedProfile[]>('/instagram-official/connected-profiles');

export const getConnectedProfile = (username: string) => api<ConnectedProfileDetails>(`/instagram-official/profile?username=${encodeURIComponent(username)}`);

export const getConnectedInsights = (username: string, from: string, to: string) => api<AccountInsights>(`/instagram-official/insights?${new URLSearchParams({ username, from, to })}`);

export const getConnectedDemographics = (username: string, audience: 'engaged' | 'followers', timeframe: 'this_week' | 'this_month') =>
  api<import('./demographics.types').AudienceDemographics>(`/instagram-official/demographics?${new URLSearchParams({ username, audience, timeframe })}`);

export const getMonitoringStatus = () => api<{ authorized: boolean }>('/monitoring/authorization');

export const disconnectMonitoring = (id: string) => api<{ disconnected: boolean }>(`/connections/instagram/${encodeURIComponent(id)}/monitoring`, { method: 'DELETE' });
