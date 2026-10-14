export const permissions = {
  'configuration:workspace:update': 'Editar nome do workspace',
  'profiles:view': 'Consultar perfis e métricas', 'profiles:create': 'Cadastrar perfis',
  'profiles:update': 'Editar perfis', 'profiles:delete': 'Excluir perfis',
  'analysis:run': 'Executar análises', 'brand:manage': 'Configurar a marca',
  'configuration:groups:read': 'Consultar grupos',
  'configuration:groups:write': 'Criar grupos',
  'configuration:groups:update': 'Editar grupos',
  'configuration:groups:delete': 'Excluir grupos',
  'configuration:access-profiles:read': 'Consultar perfis de acesso',
  'configuration:access-profiles:write': 'Criar perfis de acesso',
  'configuration:access-profiles:update': 'Editar perfis de acesso',
  'configuration:access-profiles:delete': 'Excluir perfis de acesso',
  'configuration:users:read': 'Consultar usuários e convites',
  'configuration:users:write': 'Criar usuários e convites',
  'configuration:users:update': 'Editar usuários e convites',
  'configuration:users:delete': 'Excluir usuários e convites',
} as const;
export type Permission = keyof typeof permissions;
export type Grant = { permissions: Permission[]; profiles: string[] | null };
export type WorkspaceAccess = { id: string; name: string; ownerId: string; grants: Grant[] };
export function allowed(access: WorkspaceAccess, permission: Permission, profile?: string) {
  return access.grants.some(grant => grant.permissions.includes(permission) &&
    (profile === undefined || grant.profiles === null || grant.profiles.includes(profile)));
}
export function visibleProfiles(access: WorkspaceAccess, permission: Permission): string[] | null {
  const grants = access.grants.filter(grant => grant.permissions.includes(permission));
  return grants.some(grant => grant.profiles === null) ? null : [...new Set(grants.flatMap(grant => grant.profiles || []))];
}
export function intersectProfiles(group: string[] | null, member: string[] | null): string[] | null {
  if (group === null) return member;
  return member === null ? group : group.filter(profile => member.includes(profile));
}

export const configurationCategories = ['groups', 'access-profiles', 'users'] as const;
export function configurationPermission(method: string, resource: string): Permission | undefined {
  const category = ({ groups: 'groups', roles: 'access-profiles', members: 'users', invitations: 'users' } as Record<string, string>)[resource];
  const action = ({ GET: 'read', POST: 'write', PUT: 'update', DELETE: 'delete' } as Record<string, string>)[method];
  return category && action ? `configuration:${category}:${action}` as Permission : undefined;
}
export function configurationAllowed(access: WorkspaceAccess, method: string, resource: string) {
  const permission = configurationPermission(method, resource);
  return !!permission && access.grants.some(grant => grant.profiles === null && grant.permissions.includes(permission));
}
