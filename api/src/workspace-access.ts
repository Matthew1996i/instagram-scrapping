export type Permission = 'profiles:view' | 'profiles:create' | 'profiles:update' | 'profiles:delete' | 'analysis:run' | `connections:${'read' | 'create' | 'update' | 'delete'}` | `brand:${'view' | 'create' | 'update' | 'select' | 'delete' | 'manage'}` | `configuration:${'groups' | 'access-profiles' | 'users' | 'workspace'}:${'read' | 'write' | 'update' | 'delete'}`;
export type WorkspaceAccess = { id: string; name: string; ownerId: string; grants: Array<{ permissions: Permission[]; profiles: string[] | null }> };
export function hasPermission(access: WorkspaceAccess, permission: Permission, username?: string) {
  return access.grants.some(grant => grant.permissions.includes(permission) &&
    (username === undefined || grant.profiles === null || grant.profiles.includes(username)));
}
export function profileScope(access: WorkspaceAccess, permission: Permission = 'profiles:view'): string[] | null {
  const grants = access.grants.filter(grant => grant.permissions.includes(permission));
  return grants.some(grant => grant.profiles === null) ? null : [...new Set(grants.flatMap(grant => grant.profiles || []))];
}
export function workspaceFilter(access: WorkspaceAccess) {
  return { workspace_id: access.id, deleted_at: { $exists: false } };
}
export function accessFilter(access: WorkspaceAccess, permission: Permission = 'profiles:view') {
  const scope = profileScope(access, permission);
  return { ...workspaceFilter(access), ...(scope === null ? {} : { username: { $in: scope } }) };
}
/** Legacy ownership is read-only compatibility, never a way to restore removed managed access. */
export function legacyProfileAccessFilter(access: WorkspaceAccess, permission: Permission = 'profiles:view') {
  const scope = profileScope(access, permission);
  return { subscription_managed: { $ne: true }, $or: [{ workspace_id: access.id },
    ...(access.id === access.ownerId ? [{ workspace_id: { $exists: false }, owner_id: access.ownerId }] : [])],
    ...(scope === null ? {} : { username: { $in: scope } }) };
}
export function canReadLegacyProfile(profile: RegisteredProfileRecord, access: WorkspaceAccess) {
  return readOnlyMode() && profile.subscription_managed !== true && hasPermission(access, 'profiles:view', profile.username) &&
    (profile.workspace_id === access.id || (profile.workspace_id === undefined && access.id === access.ownerId && profile.owner_id === access.ownerId));
}
type ProfileReader = { collection<T extends Document = Document>(name: string): Collection<T> };
export async function visibleProfileUsernames(database: ProfileReader, access: WorkspaceAccess) {
  const subscriptions = await database.collection('profile_subscriptions').find(accessFilter(access), { projection: { username: 1 } }).toArray();
  const legacy = readOnlyMode() ? await database.collection('registered_profiles').find(legacyProfileAccessFilter(access), { projection: { username: 1 } }).toArray() : [];
  return [...new Set([...subscriptions, ...legacy].map(profile => String(profile.username)))];
}

/** Only local subscription identity and public scheduler state cross the tenant boundary. */
export function profileRegistrationView(global: RegisteredProfileRecord, local?: ProfileSubscriptionRecord) {
  return { _id: local?._id ?? global._id, username: global.username, source: global.source,
    enabled: local?.enabled ?? global.enabled, next_run_at: global.next_run_at,
    updated_at: local?.updated_at ?? global.updated_at, created_at: local?.created_at ?? global.created_at,
    instagram_username: global.instagram_username ?? local?.instagram_username,
    initial_mapping_state: global.initial_mapping_state,
    initial_mapping_completed_at: global.initial_mapping_completed_at,
    initial_mapping_retry_at: global.initial_mapping_retry_at };
}
import type { Collection, Document } from 'mongodb';
import type { RegisteredProfileRecord, ProfileSubscriptionRecord } from './mongoose-models';
import { readOnlyMode } from './read-only-mode';

