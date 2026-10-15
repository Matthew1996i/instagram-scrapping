'use server';
import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { listProfiles, getProfileDashboard, getProfileMetadata, getPost, correctProfileUsername, getPublicationPerformance, getProfilePosts, getProfileAudience, periodAnalysis, getCellComments } from './profiles.service';
import type { PostType, AudienceCell } from './profiles.types';

/** UI adapter only: all data access and backend processing belong to the independent API. */
export async function readPost(shortcode: string) { return getPost(shortcode); }
export async function readProfiles() { return listProfiles(); }
export async function readProfileMetadata(username: string) { return getProfileMetadata(username); }
export async function readProfileDashboard(username: string) { return getProfileDashboard(username); }
export async function readProfilePosts(username: string, page: number, type: PostType) {
  return getProfilePosts(username, page, type);
}

export async function readProfileAudience(username: string, from: string, to: string) {
  return getProfileAudience(username, from, to);
}
export async function readPeriodAnalysis(username: string, from: string, to: string, start = false, cell?: AudienceCell) {
  return periodAnalysis(username, from, to, start, cell);
}
export async function readCellComments(username: string, from: string, to: string, cell: AudienceCell, page: number) {
  return getCellComments(username, from, to, cell, page);
}

export async function readPublicationPerformance(username: string, from: string, to: string, allTime = false) { return getPublicationPerformance(username, from, to, allTime); }

export async function editProfileUsername(username: string, handle: string) {
  try {
    const result = await correctProfileUsername(username, handle);
    revalidatePath('/'); revalidatePath(`/profiles/${username}`); revalidatePath('/brand');
    return { ok: true as const, ...result };
  } catch (error) {
    unstable_rethrow(error);
    return { ok: false as const, error: error instanceof Error ? error.message : 'Não foi possível salvar o usuário.' };
  }
}
