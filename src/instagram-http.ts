import type { APIRequestContext } from 'playwright';
import { ContentUnavailable, contentResponse, type InstagramApi } from './instagram-content';

// Public web application ID present in the supplied Instagram HAR captures.
export const INSTAGRAM_WEB_APP_ID = '936619743392459';

export class InstagramHttp implements InstagramApi {
  constructor(private readonly context: APIRequestContext, private readonly wait: () => Promise<void>,
    private readonly observe: (fields: Record<string, unknown>) => void,
    private readonly appId = process.env.INSTAGRAM_APP_ID || INSTAGRAM_WEB_APP_ID) {}

  async json(path: string): Promise<Record<string, any>> {
    const url = new URL(path, 'https://www.instagram.com');
    if (!path.startsWith('/api/v1/') || url.origin !== 'https://www.instagram.com' ||
      !url.pathname.startsWith('/api/v1/')) throw new ContentUnavailable('invalid_content_path');
    const waitingAt = Date.now();
    await this.wait();
    const started = Date.now();
    const state = await this.context.storageState();
    const csrf = state.cookies.find(cookie => cookie.name === 'csrftoken' &&
      ['.instagram.com', 'instagram.com', 'www.instagram.com'].includes(cookie.domain))?.value ?? '';
    const response = await this.context.get(url.href, { timeout: 20_000, maxRedirects: 0,
      headers: { 'x-ig-app-id': this.appId, 'x-csrftoken': csrf, 'x-requested-with': 'XMLHttpRequest',
        accept: 'application/json', referer: 'https://www.instagram.com/' } });
    try {
      const headers = response.headers();
      const data = headers['content-type']?.includes('application/json') ? await response.json().catch(() => null) : null;
      this.observe({ event: 'instagram_http_request', path: url.pathname, status: response.status(),
        waitMs: started - waitingAt, durationMs: Date.now() - started });
      return contentResponse({ status: response.status(), data, retryAfter: headers['retry-after'],
        expired: response.status() === 401 || (headers.location ?? '').includes('/accounts/login') });
    } finally { await response.dispose(); }
  }
}
