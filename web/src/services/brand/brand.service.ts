import { api } from '@/core/api/client';
import type { Brand, BrandAudience } from './brand.types';
export const getBrand = async () => (await api<{ brand: Brand | null }>('/brand')).brand;
export const saveBrand = (brand: Pick<Brand, 'name' | 'usernames'>) => api<Brand>('/brand', { method: 'PUT', body: JSON.stringify(brand) });
export const getBrandAudience = (from: string, to: string, unit: string, comparisonTo?: string) =>
  api<BrandAudience>(`/brand/audience?${new URLSearchParams({ from, to, ...(unit ? { unit } : {}), ...(comparisonTo ? { comparisonTo } : {}) })}`);
