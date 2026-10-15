'use server';
import { getBrand, getBrandAudience, saveBrand, listBrandConfigurations, createBrandConfiguration, activateBrandConfiguration, deleteBrandConfiguration, updateBrandConfiguration } from './brand.service';
import { listProfiles } from '@/services/profiles/profiles.service';
import type { Brand } from './brand.types';
export async function configureBrand(brand: Pick<Brand, 'name' | 'usernames'>) { return saveBrand(brand); }
export async function readBrandConfigurations() { return listBrandConfigurations(); }
export async function readCurrentBrand() { return getBrand(); }
export async function createConfiguration(brand: Pick<Brand, 'name' | 'usernames'>) { return createBrandConfiguration(brand); }
export async function activateConfiguration(id: string) { return activateBrandConfiguration(id); }
export async function removeConfiguration(id: string) { return deleteBrandConfiguration(id); }
export async function updateConfiguration(id: string, brand: Pick<Brand, 'name' | 'usernames'>) { return updateBrandConfiguration(id, brand); }
export async function readBrandSetup() {
  const [brand, profiles, configurations] = await Promise.all([getBrand(), listProfiles(), listBrandConfigurations()]);
  return { brand, profiles, configurations };
}
export async function readBrandPeriods(from: string, to: string, previousFrom: string, previousTo: string, unit: string, configurationId?: string) {
  const [current, previous] = await Promise.all([
    getBrandAudience(from, to, unit, undefined, configurationId), getBrandAudience(previousFrom, previousTo, unit, to, configurationId).catch(() => null),
  ]);
  return { current, previous };
}

export async function readBrandPublicationPerformance(from: string, to: string, unit: string, allTime = false, configurationId?: string) {
  const { api } = await import('@/core/api/client');
  return api<import('@/services/profiles/profiles.types').PublicationPerformance[]>(`/brand/publications/performance?${new URLSearchParams({ from, to, ...(unit ? { unit } : {}), ...(allTime ? { allTime: 'true' } : {}), ...(configurationId ? { configurationId } : {}) })}`);
}
