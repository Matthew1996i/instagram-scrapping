import { api } from '@/core/api/client';
import type { JevSettings } from './settings.types';

export const getJevSettings = () => api<JevSettings>('/settings/jev');
export const saveJevKey = (key: string) => api<JevSettings>('/settings/jev', {
  method: 'POST', body: JSON.stringify({ key }),
});
export const clearJevKey = () => api<JevSettings>('/settings/jev', { method: 'DELETE' });
