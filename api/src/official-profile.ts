import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { IdentityRequest } from './identity.guard';

export type OfficialPreview = { username: string; name: string; biography: string; followers: number | null;
  posts: number | null; imageUrl: string | null; fetchedAt: string; provider: 'meta' };
export const officialProfile = async (request: IdentityRequest, username: string, persist = false): Promise<OfficialPreview> => {
  if (!process.env.OFFICIAL_SERVICE_KEY) throw new ServiceUnavailableException('O serviço de conexões ainda não foi configurado.');
  let response: Response;
  try { response = await fetch(`${process.env.OFFICIAL_SERVICE_URL || 'http://127.0.0.1:3006'}/profiles/${encodeURIComponent(username)}?persist=${persist}`, {
    headers: { 'x-internal-key': process.env.OFFICIAL_SERVICE_KEY, authorization: request.headers.authorization!, 'x-workspace-id': request.identity.workspace.id },
    signal: AbortSignal.timeout(25_000), cache: 'no-store', redirect: 'error',
  }); } catch { throw new ServiceUnavailableException('A prévia está temporariamente indisponível.'); }
  const result = await response.json().catch(() => ({ message: 'Resposta inválida da integração.' }));
  if (!response.ok) throw new HttpException(result, response.status);
  return result as OfficialPreview;
};
export const connectedProfiles = async (request: IdentityRequest): Promise<Array<{ username: string; imageUrl: string | null } & Record<string, unknown>>> => {
  if (!process.env.OFFICIAL_SERVICE_KEY) throw new ServiceUnavailableException('O serviço de conexões ainda não foi configurado.');
  const response = await fetch(`${process.env.OFFICIAL_SERVICE_URL || 'http://127.0.0.1:3006'}/connected-profiles`, {
    headers: { 'x-internal-key': process.env.OFFICIAL_SERVICE_KEY, authorization: request.headers.authorization!,
      'x-workspace-id': request.identity.workspace.id }, signal: AbortSignal.timeout(90_000), cache: 'no-store', redirect: 'error',
  }).catch(() => { throw new ServiceUnavailableException('Não foi possível carregar os perfis conectados.'); });
  const result = await response.json().catch(() => ({ message: 'Resposta inválida da integração.' }));
  if (!response.ok) throw new HttpException(result, response.status);
  return result;
};
