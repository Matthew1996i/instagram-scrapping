export type Workspace = { id: string; name: string; ownerId: string; grants: { permissions: string[]; profiles: string[] | null }[] };
export type AuthContext = { recoverWorkspace?: boolean; user: { id: string; name: string; email: string; firstName?: string; lastName?: string; phone?: string; avatarUrl?: string }; workspace: Workspace };
export type Role = { _id: string; name: string; permissions: string[] };
export type Group = { _id: string; name: string; roleIds: string[]; profiles: string[] | null; userIds?: string[] };
export type Member = { userId: string; groupIds: string[]; user?: { name: string; email: string } };
export type Management = { workspace: Workspace; roles: Role[]; groups: Group[]; members: Member[];
  invitations: { _id: string; email: string; expiresAt: string }[]; permissions: Record<string, string> };
export type ConfigurationCategory = 'groups' | 'access-profiles' | 'users' | 'workspace';
export function canConfigure(workspace: Workspace | undefined, action: 'read' | 'write' | 'update' | 'delete', category?: ConfigurationCategory) {
  return !!workspace?.grants.some(g => g.profiles === null && (category ? g.permissions.includes(`configuration:${category}:${action}`) : ['groups', 'access-profiles', 'users'].some(c => g.permissions.includes(`configuration:${c}:${action}`))));
}
export function canManage(workspace?: Workspace) { return canConfigure(workspace, 'read'); }
export const canConnectAction = (workspace: Workspace | undefined, action: 'read' | 'create' | 'update' | 'delete') =>
  !!workspace?.grants.some(grant => grant.profiles === null && grant.permissions.includes(`connections:${action}`));
export function canViewBrand(workspace?: Workspace) {
  return !!workspace?.grants.some(grant => grant.profiles === null &&
    (grant.permissions.includes('brand:view') || grant.permissions.includes('brand:manage')));
}
export function canBrandAction(workspace: Workspace | undefined, action: 'view' | 'create' | 'update' | 'select' | 'delete') {
  return !!workspace?.grants.some(grant => grant.profiles === null &&
    (grant.permissions.includes(`brand:${action}`) || action !== 'delete' && grant.permissions.includes('brand:manage')));
}

export type WorkspaceListItem = { _id: string; name: string; ownerId: string; canEdit: boolean; canDelete: boolean };
