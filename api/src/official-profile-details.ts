import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { IdentityRequest } from './identity.guard';

type OfficialMedia = { id: string; media_type?: string; media_url?: string; thumbnail_url?: string; caption?: string;
  permalink?: string; timestamp?: string; like_count?: number; comments_count?: number; children?: { data?: OfficialMedia[] } };
export type OfficialDetails = { connectionId?: string; id: string; username: string; name?: string; biography?: string; website?: string;
  profile_picture_url?: string; followers_count?: number; follows_count?: number; media_count?: number;
  fetchedAt: string; media?: { data?: OfficialMedia[] } };
export const officialDetails = async (request: IdentityRequest, username: string, mediaOnly = false): Promise<OfficialDetails> => {
  if (!process.env.OFFICIAL_SERVICE_KEY) throw new ServiceUnavailableException('Integração não configurada.');
  const response = await fetch(`${process.env.OFFICIAL_SERVICE_URL || 'http://127.0.0.1:3006'}/profile-${mediaOnly ? 'media' : 'details'}/${encodeURIComponent(username)}`, {
    headers: { 'x-internal-key': process.env.OFFICIAL_SERVICE_KEY, authorization: request.headers.authorization!,
      'x-workspace-id': request.identity.workspace.id }, signal: AbortSignal.timeout(30_000), cache: 'no-store', redirect: 'error',
  }).catch(() => { throw new ServiceUnavailableException('Não foi possível consultar os dados do Instagram.'); });
  const result = await response.json().catch(() => ({ message: 'Resposta inválida da integração.' }));
  if (!response.ok) throw new HttpException(result, response.status);
  return result;
};
export const officialDetailResponse = (profile: OfficialDetails) => {
  const parameters = `connected=1&username=${encodeURIComponent(profile.username)}&version=${encodeURIComponent(profile.fetchedAt)}`;
  return { connectionId: profile.connectionId, username: profile.username, name: profile.name || profile.username, biography: profile.biography || '',
    imageUrl: profile.profile_picture_url ? `/api/assets/instagram-official/avatar?${parameters}` : null,
    followers: profile.followers_count ?? null, following: profile.follows_count ?? null, posts: profile.media_count ?? null,
    fetchedAt: profile.fetchedAt, publications: (profile.media?.data || []).map(media => ({ id: media.id,
      type: media.media_type || null, caption: media.caption || '', publishedAt: media.timestamp || null,
      likes: media.like_count ?? null, comments: media.comments_count ?? null,
      imageUrl: media.media_url || media.thumbnail_url || media.children?.data?.length
        ? `/api/assets/instagram-official/media?${parameters}&mediaId=${encodeURIComponent(media.id)}` : null,
    })) };
};
