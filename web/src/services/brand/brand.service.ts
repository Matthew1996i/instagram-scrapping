import { api } from '@/core/api/client';
import type { Brand, BrandAudience } from './brand.types';
import type { BrandConfiguration } from './brand.types';
export const getBrand = async () => (await api<{ brand: Brand | null }>('/brand')).brand;
export const saveBrand = (brand: Pick<Brand, 'name' | 'usernames'>) => api<Brand>('/brand', { method: 'PUT', body: JSON.stringify(brand) });
export const listBrandConfigurations = () => api<BrandConfiguration[]>('/brand/configurations');
export const createBrandConfiguration = (brand: Pick<Brand, 'name' | 'usernames'>) => api<Brand>('/brand/configurations', { method: 'POST', body: JSON.stringify(brand) });
export const activateBrandConfiguration = (id: string) => api<Brand>(`/brand/configurations/${encodeURIComponent(id)}/activate`, { method: 'POST' });
export const deleteBrandConfiguration = (id: string) => api<{ deleted: boolean }>(`/brand/configurations/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const updateBrandConfiguration = (id: string, brand: Pick<Brand, 'name' | 'usernames'>) => api<Brand>(`/brand/configurations/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(brand) });
export const getBrandAudience = (from: string, to: string, unit: string, comparisonTo?: string, configurationId?: string) =>
  api<BrandAudience>(`/brand/audience?${new URLSearchParams({ from, to, ...(unit ? { unit } : {}), ...(comparisonTo ? { comparisonTo } : {}), ...(configurationId ? { configurationId } : {}) })}`);
