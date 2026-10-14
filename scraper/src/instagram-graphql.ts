import type { APIRequestContext } from 'playwright';
import { ContentUnavailable, contentResponse, responseRedirectPath, requireAuthenticatedSession } from './instagram-content';
import { AuthFailure } from './auth-errors';
import { INSTAGRAM_WEB_APP_ID } from './instagram-http';

type Operation = 'post_metadata' | 'post_comments' | 'comment_replies' | 'profile_metadata' | 'profile_posts';
const bootstrap = new WeakMap<APIRequestContext, { dtsg: string; lsd: string }>();

/** Reuses the logged-in HTTP context; never navigates to a publication. */
export class InstagramGraphql {
  constructor(private readonly context: APIRequestContext,
    private readonly check: () => void | Promise<void>,
    private readonly observe: (fields: Record<string, unknown>) => void) {}

  private async tokens(headers: Record<string, string>) {
    const saved = bootstrap.get(this.context);
    if (saved) return saved;
    await this.check();
    const started = Date.now();
    const response = await this.context.get('https://www.instagram.com/', {
      headers, timeout: 20_000, maxRedirects: 0,
    });
    try {
      const body = await response.text();
      if (response.status() === 200 || response.status() >= 300 && response.status() < 400)
        await requireAuthenticatedSession(this.context);
      contentResponse({ status: response.status(), data: {}, retryAfter: response.headers()['retry-after'],
        redirectPath: responseRedirectPath(response.headers().location),
        expired: response.status() === 401 || (response.headers().location ?? '').includes('/accounts/login') });
      const token = (name: string) => body.match(new RegExp('\\["' + name + '",\\[\\],\\{"token":"([^"\\\\]+)"'))?.[1] ?? '';
      const value = { dtsg: token('DTSGInitialData'), lsd: token('LSD') };
      if (!value.dtsg || !value.lsd) throw new ContentUnavailable('graphql_bootstrap_unavailable');
      bootstrap.set(this.context, value);
      return value;
    } finally {
      this.observe({ event: 'instagram_graphql_request', operation: 'bootstrap', status: response.status(), durationMs: Date.now() - started });
      await response.dispose();
    }
  }

  async query(operation: Operation, variables: Record<string, unknown>): Promise<Record<string, any>> {
    await this.check();
    const state = await this.context.storageState();
    const cookie = (name: string) => state.cookies.find(c => c.name === name &&
      ['.instagram.com', 'instagram.com', 'www.instagram.com'].includes(c.domain))?.value ?? '';
    const headers = { 'x-ig-app-id': process.env.INSTAGRAM_APP_ID || INSTAGRAM_WEB_APP_ID,
      'x-csrftoken': cookie('csrftoken'), 'x-requested-with': 'XMLHttpRequest',
      referer: 'https://www.instagram.com/', accept: 'application/json' };
    let body: URLSearchParams | undefined;
    let lsd = '';
    let friendlyName = 'PolarisPostRootQuery';
    if (operation === 'post_metadata' || operation === 'profile_metadata' || operation === 'profile_posts') {
      const tokens = await this.tokens(headers);
      lsd = tokens.lsd;
      const docId = operation === 'profile_posts'
        ? process.env.INSTAGRAM_PROFILE_POSTS_GRAPHQL_DOC_ID || '28542612348729311'
        : operation === 'profile_metadata'
          ? process.env.INSTAGRAM_PROFILE_GRAPHQL_DOC_ID || '28036671149327607'
          : process.env.INSTAGRAM_POST_GRAPHQL_DOC_ID || '29131271483123635';
      friendlyName = operation === 'profile_posts' ? 'PolarisProfilePostsQuery'
        : operation === 'profile_metadata' ? 'PolarisProfilePageContentQuery' : 'PolarisPostRootQuery';
      if (!/^\d+$/.test(docId)) throw new ContentUnavailable('graphql_document_id_invalid');
      body = new URLSearchParams({ av: cookie('ds_user_id'), __user: '0', __a: '1', __d: 'www',
        fb_api_caller_class: 'RelayModern', fb_api_req_friendly_name: friendlyName,
        doc_id: docId, server_timestamps: 'true', fb_dtsg: tokens.dtsg, lsd,
        jazoest: '2' + [...tokens.dtsg].reduce((sum, char) => sum + char.charCodeAt(0), 0),
        variables: JSON.stringify({ ...variables,
          __relay_internal__pv__PolarisShortDramaEnabledrelayprovider: false,
          __relay_internal__pv__PolarisMultiCaptionCarouselEnabledrelayprovider: false,
          ...(operation !== 'post_metadata' ? {
            __relay_internal__pv__PolarisReelsRecoDebugOverlayEnabledrelayprovider: false,
            __relay_internal__pv__PolarisCASB976ProfileEnabledrelayprovider: false,
            __relay_internal__pv__PolarisCannesGuardianExperienceEnabledrelayprovider: false,
            __relay_internal__pv__PolarisWebSchoolsEnabledrelayprovider: false,
            __relay_internal__pv__PolarisRepostsConsumptionEnabledrelayprovider: false,
          } : {}) }) });
    }
    await this.check();
    const started = Date.now();
    const response = body
      ? await this.context.post('https://www.instagram.com/api/graphql', { data: body.toString(),
        timeout: 20_000, maxRedirects: 0, headers: { ...headers,
          'content-type': 'application/x-www-form-urlencoded', 'x-fb-friendly-name': friendlyName,
          'x-fb-lsd': lsd, origin: 'https://www.instagram.com' } })
      : await this.context.get('https://www.instagram.com/graphql/query/', { timeout: 20_000, maxRedirects: 0,
        headers, params: { query_hash: operation === 'post_comments'
          ? '97b41c52301f77ce508f55e66d17620e' : '51fdd02b67508306ad4484ff574a0b62',
          variables: JSON.stringify(variables) } });
    try {
      const text = await response.text();
      if (response.status() === 200 || response.status() >= 300 && response.status() < 400)
        await requireAuthenticatedSession(this.context);
      let data: Record<string, any> | null = null;
      try { data = JSON.parse(text.replace(/^for \(;;\);/, '')); } catch { /* handled below */ }
      this.observe({ event: 'instagram_graphql_request', operation, status: response.status(),
        durationMs: Date.now() - started, bytes: text.length, errorCount: data?.errors?.length ?? 0 });
      const result = contentResponse({ status: response.status(), data, retryAfter: response.headers()['retry-after'],
        redirectPath: responseRedirectPath(response.headers().location),
        expired: response.status() === 401 || data?.require_login === true ||
          (response.headers().location ?? '').includes('/accounts/login') });
      if (result.errors?.length && !result.data) throw new ContentUnavailable('graphql_operation_unavailable');
      return result;
    } catch (error) {
      if (error instanceof AuthFailure) {
        error.operation = operation;
        error.variables = Object.fromEntries(Object.entries(variables).filter(([key]) =>
          ['shortcode', 'comment_id', 'username', 'id', 'first'].includes(key)));
      }
      throw error;
    } finally { await response.dispose(); }
  }
}
