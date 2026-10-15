import type { ProfileAudience } from '../profiles/profiles.types';
export type Brand = { name: string; usernames: string[]; updatedAt: string; configurationId?: string };
export type BrandConfiguration = Brand & { _id: string };
export type BrandAudience = Omit<ProfileAudience, 'comments'> & { brand: string; units: string[];
  comments: Array<NonNullable<ProfileAudience['comments']>[number] & { question: boolean; units: string[] }> };
export type BrandPeriods = { current: BrandAudience; previous: BrandAudience | null };
export type AttentionKind = 'unanswered' | 'booking' | 'negative';
