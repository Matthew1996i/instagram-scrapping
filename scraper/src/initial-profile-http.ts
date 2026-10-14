import { readFile, writeFile } from 'node:fs/promises';
import { request, type APIRequestContext } from 'playwright';
import { configuredLogins } from './instagram-logins';
import { InstagramGraphql } from './instagram-graphql';
import { browserProfileUser } from './browser-profile';
import { profileCounts, profileDetails } from './social-graph';
import { ContentUnavailable, contentResponse, responseRedirectPath, requireAuthenticatedSession } from './instagram-content';
import { logger } from './logging';
import type { Profile } from './instagram.types';
import { AuthFailure } from './auth-errors';
import { controlledHttp } from './adaptive-http';

type Login = ReturnType<typeof configuredLogins>[number];
const log = (transport = 'tor') => logger().child({ component: 'initial-profile', transport });

/** A first metadata read on the new Tor route, using the existing authenticated cookies. */
export async function initialProfileHttp(username: string, logins: Array<{ options: Login; index: number }>,
  onAuthenticated?: (index: number, startedAt: string) => Promise<void>,
  verifyOperation?: (http: APIRequestContext, index: number, username: string) => Promise<void>,
  transport: 'direct' | 'tor' = 'tor'): Promise<Profile> {
  for (const { options, index } of logins) {
    if (transport === 'tor' && !options.tor) continue;
    const started = Date.now();
    let http: Awaited<ReturnType<typeof request.newContext>> | undefined;
    try {
      const paused = await readFile(`${options.sessionFile}.initial-profile-${transport}.json`, 'utf8')
        .catch(error => { if (error.code === 'ENOENT') return '{}'; throw error; });
      const pause = JSON.parse(paused);
      const deadline = !pause.operation || ['profile_metadata', 'profile_identity', 'graphql_bootstrap'].includes(pause.operation)
        ? pause.nextRetryAt : null;
      if (deadline && Date.parse(deadline) > Date.now())
        throw new ContentUnavailable('initial_profile_tor_cooldown');
      const storage = JSON.parse(await readFile(options.sessionFile, 'utf8'));
      if (!storage.cookies?.some((cookie: { name: string; value: string; expires: number; domain: string }) =>
        cookie.name === 'sessionid' && cookie.value &&
        ['.instagram.com', 'instagram.com', 'www.instagram.com'].includes(cookie.domain) &&
        (cookie.expires === -1 || cookie.expires * 1000 > Date.now())))
        throw new ContentUnavailable('authenticated_session_required');
      http = controlledHttp(await request.newContext({ storageState: storage, proxy: transport === 'tor' ? { server: options.tor!.proxyServer } : options.proxy }),
        `login_${index + 1}`, transport, verifyOperation ? 'recovery' : 'initial');
      const response = await http.get(`https://www.instagram.com/${encodeURIComponent(username)}/`,
        { timeout: 20_000, maxRedirects: 0 });
      let id: string | undefined;
      try {
        if (response.status() === 200 || response.status() >= 300 && response.status() < 400)
          await requireAuthenticatedSession(http);
        contentResponse({ status: response.status(), data: {}, retryAfter: response.headers()['retry-after'],
          redirectPath: responseRedirectPath(response.headers().location),
          expired: response.status() === 401 || (response.headers().location ?? '').includes('/accounts/login') });
        const html = await response.text();
        for (const match of html.matchAll(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
          try {
            const user = browserProfileUser(JSON.parse(match[1]), username);
            if (user && (user.pk || user.id)) { id = String(user.pk || user.id); break; }
          } catch { /* Ignore unrelated script payloads. */ }
        }
        id ??= html.match(/"profile_id"\s*:\s*"(\d+)"/)?.[1];
        id ??= html.match(/<meta[^>]+property="instapp:owner_user_id"[^>]+content="(\d+)"/)?.[1];
      } finally {
        log(transport).info({ event: 'initial_profile_identity_http', username, login: index + 1,
          status: response.status(), browserUsed: false }, 'initial_profile_identity_http');
        await response.dispose();
      }
      if (!id || !/^\d+$/.test(id)) throw new ContentUnavailable('profile_identity_not_exposed');
      const graph = new InstagramGraphql(http, () => {}, fields =>
        log(transport).info({ ...fields, username, login: index + 1 }, 'instagram_graphql_request'));
      const user = browserProfileUser(await graph.query('profile_metadata', { id, enable_integrity_filters: true }), username);
      if (!user) throw new ContentUnavailable('graphql_profile_not_exposed');
      const counts = profileCounts(user, username), details = profileDetails(user, username);
      if (!details || counts.followers === null || counts.following === null)
        throw new ContentUnavailable('graphql_profile_counts_not_exposed');
      const at = new Date().toISOString();
      await verifyOperation?.(http, index, username);
      await onAuthenticated?.(index, new Date(started).toISOString());
      log(transport).info({ event: 'initial_profile_http_authenticated', username, login: index + 1,
        durationMs: Date.now() - started, browserUsed: false, postsEnumerated: false }, 'initial_profile_http_authenticated');
      return { username, url: `https://www.instagram.com/${username}/`,
        title: details.fullName || username, description: details.biography,
        imageUrl: details.imageUrl ?? null, ...details, links: [],
        counts: { ...counts, posts: user.media_count ?? null },
        instagramId: id, profileMappedAt: at, fetchedAt: at };
    } catch (error) {
      if (error instanceof AuthFailure && error.code === 'instagram_rate_limited') {
        await writeFile(`${options.sessionFile}.initial-profile-${transport}.json`, JSON.stringify({
          reason: error.code, operation: error.operation ?? 'profile_identity',
          nextRetryAt: new Date(Date.now() + Math.max(30_000, error.retryAfterMs)).toISOString(),
        }), { mode: 0o600 });
      }
      const reason = error instanceof ContentUnavailable ? error.reason
        : error && typeof error === 'object' && 'code' in error ? String(error.code) : 'tor_profile_request_failed';
      log(transport).warn({ event: 'initial_profile_tor_attempt_failed', username, login: index + 1, reason,
        durationMs: Date.now() - started }, 'initial_profile_tor_attempt_failed');
    } finally { await http?.dispose(); }
  }
  throw new ContentUnavailable('initial_profile_tor_sessions_unavailable');
}

export const initialProfileThroughTor = initialProfileHttp;
