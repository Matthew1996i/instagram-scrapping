'use server';
import { getBrand, getBrandAudience, saveBrand } from './brand.service';
import { listProfiles } from '@/services/profiles/profiles.service';
import type { Brand } from './brand.types';
export async function configureBrand(brand: Pick<Brand, 'name' | 'usernames'>) { return saveBrand(brand); }
export async function readBrandSetup() {
  const [brand, profiles] = await Promise.all([getBrand(), listProfiles()]);
  return { brand, profiles };
}
export async function readBrandPeriods(from: string, to: string, previousFrom: string, previousTo: string, unit: string) {
  const [current, previous] = await Promise.all([
    getBrandAudience(from, to, unit), getBrandAudience(previousFrom, previousTo, unit, to).catch(() => null),
  ]);
  return { current, previous };
}

export async function readBrandPublicationPerformance(from: string, to: string, unit: string) {
  const { api } = await import('@/core/api/client');
  return api<import('@/services/profiles/profiles.types').PublicationPerformance[]>(`/brand/publications/performance?${new URLSearchParams({ from, to, ...(unit ? { unit } : {}) })}`);
}
