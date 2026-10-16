import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { IdentityRequest } from './identity.guard';
export const officialInsights = async (request: IdentityRequest, username: string, from: string, to: string, section = 'all'): Promise<unknown> => {
  if (!process.env.OFFICIAL_SERVICE_KEY) throw new ServiceUnavailableException('Integração não configurada.');
  const response = await fetch(`${process.env.OFFICIAL_SERVICE_URL || 'http://127.0.0.1:3006'}/profile-insights/${encodeURIComponent(username)}?${new URLSearchParams({ from, to, section })}`, {
    headers: { 'x-internal-key': process.env.OFFICIAL_SERVICE_KEY, authorization: request.headers.authorization!,
      'x-workspace-id': request.identity.workspace.id }, signal: AbortSignal.timeout(45_000), cache: 'no-store', redirect: 'error',
  }).catch(() => { throw new ServiceUnavailableException('Não foi possível consultar os insights do Instagram.'); });
  const result = await response.json().catch(() => ({ message: 'Resposta inválida da integração.' }));
  if (!response.ok) throw new HttpException(result, response.status);
  return result;
};

export const officialDemographics = async (request: IdentityRequest, username: string, audience: string, timeframe: string): Promise<unknown> => {
  if (!process.env.OFFICIAL_SERVICE_KEY) throw new ServiceUnavailableException('Integração não configurada.');
  const response = await fetch(`${process.env.OFFICIAL_SERVICE_URL || 'http://127.0.0.1:3006'}/profile-demographics/${encodeURIComponent(username)}?${new URLSearchParams({ audience, timeframe })}`, {
    headers: { 'x-internal-key': process.env.OFFICIAL_SERVICE_KEY, authorization: request.headers.authorization!,
      'x-workspace-id': request.identity.workspace.id }, signal: AbortSignal.timeout(25_000), cache: 'no-store', redirect: 'error',
  }).catch(() => { throw new ServiceUnavailableException('Não foi possível consultar os dados demográficos.'); });
  const result = await response.json().catch(() => ({ message: 'Resposta inválida da integração.' }));
  if (!response.ok) throw new HttpException(result, response.status);
  return result;
};

export const officialStories = async (request: IdentityRequest, username: string, storyId?: string, from = '', to = ''): Promise<unknown> => {
  if (!process.env.OFFICIAL_SERVICE_KEY) throw new ServiceUnavailableException('Integração não configurada.');
  const path = storyId ? `story-image/${encodeURIComponent(username)}/${encodeURIComponent(storyId)}` : `profile-stories/${encodeURIComponent(username)}?${new URLSearchParams({ from, to })}`;
  const response = await fetch(`${process.env.OFFICIAL_SERVICE_URL || 'http://127.0.0.1:3006'}/${path}`, {
    headers: { 'x-internal-key': process.env.OFFICIAL_SERVICE_KEY, authorization: request.headers.authorization!,
      'x-workspace-id': request.identity.workspace.id }, signal: AbortSignal.timeout(40_000), cache: 'no-store', redirect: 'error',
  }).catch(() => { throw new ServiceUnavailableException('Não foi possível consultar os stories.'); });
  const result = await response.json().catch(() => ({ message: 'Resposta inválida da integração.' }));
  if (!response.ok) throw new HttpException(result, response.status);
  return result;
};
