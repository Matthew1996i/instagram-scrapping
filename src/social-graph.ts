import type { Account } from './instagram.types';
import { parseAccount } from './engagement-parser';

export type RelationshipDirection = 'followers' | 'following';
export type RelationshipCapture = {
  username: string; direction: RelationshipDirection; reportedCount: number | null;
  accounts: Account[]; complete: boolean; status: 'complete' | 'partial' | 'unavailable';
  capturedAt: string;
};

function object(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
}

function numeric(value: unknown): number | null {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : null;
}

export function profileUser(payload: unknown): Record<string, any> {
  const root = object(payload);
  const data = object(root.data);
  return object(data.user ?? object(data.xdt_api__v1__users__web_profile_info).user ?? root.user ?? root);
}

export function profileCounts(payload: unknown, expectedUsername?: string): { followers: number | null; following: number | null } {
  const user = profileUser(payload);
  if (expectedUsername && String(user.username ?? '').toLowerCase() !== expectedUsername.toLowerCase())
    return { followers: null, following: null };
  return {
    followers: numeric(user.follower_count ?? object(user.edge_followed_by).count),
    following: numeric(user.following_count ?? object(user.edge_follow).count),
  };
}

export function profileDetails(payload: unknown, expectedUsername: string) {
  const user = profileUser(payload);
  if (String(user.username ?? '').toLowerCase() !== expectedUsername.toLowerCase()) return null;
  const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
  const picture = text(object(user.hd_profile_pic_url_info).url ?? user.profile_pic_url_hd ?? user.profile_pic_url);
  return { biography: text(user.biography), externalUrl: text(user.external_url), fullName: text(user.full_name),
    ...(picture?.startsWith('https://') ? { imageUrl: picture } : {}),
    category: text(user.category_name ?? user.category),
    isVerified: typeof user.is_verified === 'boolean' ? user.is_verified : null,
    isPrivate: typeof user.is_private === 'boolean' ? user.is_private : null };
}

export function relationshipAccounts(payload: unknown, direction: RelationshipDirection): Account[] {
  const root = object(payload);
  const user = object(object(root.data).user ?? root.user);
  const edge = object(user[direction === 'followers' ? 'edge_followed_by' : 'edge_follow']);
  const entries = Array.isArray(root.users) ? root.users
    : Array.isArray(object(root.data).users) ? object(root.data).users
    : Array.isArray(edge.edges) ? edge.edges.map((e: unknown) => object(e).node) : [];
  const unique = new Map<string, Account>();
  for (const entry of entries) {
    const account = parseAccount(entry);
    if (account) unique.set(account.instagramId ? `ig:${account.instagramId}` : `username:${account.username}`, account);
  }
  return [...unique.values()];
}
