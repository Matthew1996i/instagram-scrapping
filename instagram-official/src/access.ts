import type { IncomingHttpHeaders } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { ConnectionError, type Identity } from './types';

export type ConnectionAction = 'read' | 'create' | 'update' | 'delete' | 'callback' | 'profile' | 'profile-list';
export const authorize = async (headers: IncomingHttpHeaders, action: ConnectionAction, request: typeof fetch = fetch, username?: string): Promise<Identity> => {
  const expected = process.env.OFFICIAL_SERVICE_KEY, supplied = headers['x-internal-key'];
  if (!expected) throw new ConnectionError(503, 'Integração indisponível.');
  if (typeof supplied !== 'string' || !timingSafeEqual(createHash('sha256').update(expected).digest(), createHash('sha256').update(supplied).digest()))
    throw new ConnectionError(403, 'Acesso interno negado.');
  if (!headers.authorization || !/^Bearer [A-Za-z0-9_-]{43}$/.test(headers.authorization)) throw new ConnectionError(401, 'Sessão inválida.');
  let response: Response;
  try { response = await request(`${process.env.IAM_URL || 'http://127.0.0.1:3005'}/auth/me`, {
    headers: { authorization: headers.authorization, ...(typeof headers['x-workspace-id'] === 'string' ? { 'x-workspace-id': headers['x-workspace-id'] } : {}) },
    signal: AbortSignal.timeout(5000), redirect: 'error', cache: 'no-store',
  }); } catch { throw new ConnectionError(503, 'Serviço de identidade indisponível.'); }
  if (response.status === 401) throw new ConnectionError(401, 'Sessão expirada.');
  if (response.status === 403) throw new ConnectionError(403, 'Sem acesso ao workspace.');
  if (!response.ok) throw new ConnectionError(503, 'Serviço de identidade indisponível.');
  const context = await response.json() as { user?: { id?: string }; workspace?: { id?: string; grants?: { profiles: string[] | null; permissions: string[] }[] } };
  if (!context.user?.id || !context.workspace?.id || !Array.isArray(context.workspace.grants)) throw new ConnectionError(503, 'Identidade inválida.');
  if (action === 'profile-list') {
    const grants = context.workspace.grants.filter(grant => grant.permissions.includes('profiles:view'));
    if (!grants.length) throw new ConnectionError(403, 'Sem permissão para consultar perfis.');
    return { userId: context.user.id, workspaceId: context.workspace.id, permissions: ['profiles:view'],
      profileScope: grants.some(grant => grant.profiles === null) ? null : [...new Set(grants.flatMap(grant => grant.profiles || []))] };
  }
  const permissions = context.workspace.grants.filter(grant => grant.profiles === null || action === 'profile' && !!username && grant.profiles.includes(username))
    .flatMap(grant => grant.permissions);
  if (!(action === 'profile' ? permissions.includes('profiles:view') || permissions.includes('profiles:create')
    : action === 'callback' ? permissions.includes('connections:create') || permissions.includes('connections:update') : permissions.includes(`connections:${action}`)))
    throw new ConnectionError(403, 'Sem permissão para esta ação nas conexões.');
  return { userId: context.user.id, workspaceId: context.workspace.id, permissions };
};
