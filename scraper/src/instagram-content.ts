import type { APIRequestContext, Page } from 'playwright';
import { AuthFailure, SessionExpired } from './auth-errors';
import { pace, retryAfterMs } from './collection-pacing';

export class ContentUnavailable extends Error {
  constructor(readonly reason: string) { super(reason); }
}

export interface InstagramApi {
  json(path: string): Promise<Record<string, any>>;
  graphql?(operation: 'post_metadata' | 'post_comments' | 'comment_replies' | 'profile_metadata' | 'profile_posts', variables: Record<string, unknown>): Promise<Record<string, any>>;
}
export type InstagramTransport = Page | InstagramApi;

export function responseRedirectPath(location?: string): string | undefined {
  if (!location) return undefined;
  try { return new URL(location, 'https://www.instagram.com').pathname; } catch { return undefined; }
}

export async function requireAuthenticatedSession(context: APIRequestContext): Promise<void> {
  const { cookies } = await context.storageState();
  if (!cookies.some(cookie => cookie.name === 'sessionid' && cookie.value &&
    ['.instagram.com', 'instagram.com', 'www.instagram.com'].includes(cookie.domain) &&
    (cookie.expires === -1 || cookie.expires * 1000 > Date.now()))) throw new SessionExpired();
}

export function contentResponse(result: { status: number; data: Record<string, any> | null;
  expired?: boolean; retryAfter?: string | null; redirectPath?: string }): Record<string, any> {
  if (result.expired || result.redirectPath?.startsWith('/accounts/login') || result.data?.message === 'login_required') throw new SessionExpired();
  if (/^\/(?:challenge|checkpoint)\//.test(result.redirectPath ?? ''))
    throw new AuthFailure('identity_verification_required', 'verification', true);
  if (result.data?.challenge || result.data?.message === 'challenge_required') throw new AuthFailure('identity_verification_required', 'verification', true);
  if (result.status === 429 || result.data?.message === 'feedback_required' || result.data?.spam === true)
    throw new AuthFailure('instagram_rate_limited', undefined, false, retryAfterMs(result.retryAfter));
  if (result.status === 403) throw new ContentUnavailable('content_access_denied');
  if (result.status !== 200 || !result.data || result.data.status === 'fail')
    throw new ContentUnavailable(result.status === 404 ? 'content_not_exposed' : 'content_request_failed');
  return result.data;
}

export async function instagramJson(page: InstagramTransport, path: string, appId: string | undefined): Promise<Record<string, any>> {
  if ('json' in page) return page.json(path);
  if (!appId) throw new ContentUnavailable('application_id_unavailable');
  if (!/^\/api\/v1\//.test(path)) throw new ContentUnavailable('invalid_content_path');
  await pace(page);
  const result = await page.evaluate(async ({ path, appId }) => {
    try {
      const csrf = document.cookie.match(/(?:^|; )csrftoken=([^;]+)/)?.[1] || '';
      const response = await fetch(path, { credentials: 'include', signal: AbortSignal.timeout(20000),
        headers: { 'x-ig-app-id': appId, 'x-csrftoken': csrf, 'x-requested-with': 'XMLHttpRequest' } });
      const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
      return { status: response.status, data, retryAfter: response.headers.get('retry-after'), expired: response.status === 401 || response.url.includes('/accounts/login') };
    } catch { return { status: 0, data: null, expired: false }; }
  }, { path, appId });
  return contentResponse(result);
}

export async function embeddedMediaData(page: Page): Promise<unknown[]> {
  return page.evaluate(() => Array.from(document.querySelectorAll('script[type="application/json"],script[type="application/ld+json"]'))
    .flatMap(script => {
      const content = script.textContent || '';
      if (content.length > 8_000_000) return [];
      try { return [JSON.parse(content)]; } catch { return []; }
    }));
}
