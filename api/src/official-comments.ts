import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { IdentityRequest } from './identity.guard';
export type MetaComment = { id: string; mediaId: string; shortcode: string | null; caption: string; text: string; username: string | null; createdAt: string; likes: number | null; parentId: string | null };
export type MetaComments = { status: 'available' | 'partial' | 'permission_required' | 'unavailable'; comments: MetaComment[]; publications: number; fetchedAt: string };
const pending = new Map<string, Promise<MetaComments>>();
export function officialComments(request: IdentityRequest, username: string, from: string, to: string) {
  const key = `${request.identity.workspace.id}:${request.identity.id}:${username}:${from}:${to}`;
  let result = pending.get(key);
  if (!result) { result = load().finally(() => pending.delete(key)); pending.set(key, result); }
  return result;
  async function load(): Promise<MetaComments> {
    if (!process.env.OFFICIAL_SERVICE_KEY) throw new ServiceUnavailableException('Integração não configurada.');
    const response = await fetch(`${process.env.OFFICIAL_SERVICE_URL || 'http://127.0.0.1:3006'}/profile-comments/${encodeURIComponent(username)}?${new URLSearchParams({ from, to })}`, {
      headers: { 'x-internal-key': process.env.OFFICIAL_SERVICE_KEY, authorization: request.headers.authorization!, 'x-workspace-id': request.identity.workspace.id },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(40_000),
    }).catch(() => { throw new ServiceUnavailableException('Não foi possível consultar os comentários do Instagram.'); });
    const body = await response.json().catch(() => ({ message: 'Resposta inválida do Instagram.' }));
    if (!response.ok) throw new HttpException(body, response.status);
    return body;
  }
}
