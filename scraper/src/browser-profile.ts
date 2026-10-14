import type { Page } from 'playwright';
import { embeddedMediaData, ContentUnavailable } from './instagram-content';
import { profileCounts, profileDetails } from './social-graph';
import { pageAuthState } from './browser-auth';
import { AuthFailure, SessionExpired } from './auth-errors';
import { retryAfterMs } from './collection-pacing';

// Hydration/GraphQL envelopes change; only accept the requested user's exact integer counts.
export function browserProfileUser(payload: unknown, username: string, expectedId?: string): Record<string, any> | null {
  const pending: unknown[] = [payload];
  let best: Record<string, any> | null = null;
  let bestScore = -1;
  const fields: Record<string, any> = {};
  for (let visited = 0; pending.length && visited < 50_000; visited++) {
    const value = pending.pop();
    if (!value || typeof value !== 'object') continue;
    if (Array.isArray(value)) { pending.push(...value.slice(0, 5000)); continue; }
    const node = value as Record<string, any>;
    const verifiedId = expectedId && /^\d+$/.test(expectedId) && String(node.pk ?? node.id ?? '') === expectedId;
    if (typeof node.username === 'string' && (node.username.toLowerCase() === username.toLowerCase() || verifiedId)) {
      for (const [key, item] of Object.entries(node)) if (item != null && item !== "") fields[key] = item;
      const counts = profileCounts(node, node.username);
      const score = Number(counts.followers !== null) * 10 + Number(counts.following !== null) * 10 +
        Number(typeof node.biography === 'string') + Number(typeof node.full_name === 'string');
      if (score > bestScore) { best = node; bestScore = score; }
    }
    pending.push(...Object.values(node).filter(item => item && typeof item === 'object'));
  }
  return best ? { ...fields, ...Object.fromEntries(Object.entries(best).filter(([, value]) => value != null && value !== "")) } : null;
}

export function exactDisplayedCount(text: string | null | undefined): number | null {
  const value = text?.trim();
  if (!value || !/^(?:\d+|\d{1,3}(?:[.,\s]\d{3})+)$/.test(value)) return null;
  const count = Number(value.replace(/[.,\s]/g, ''));
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

export class BrowserProfileCapture {
  private readonly pending = new Set<Promise<void>>();
  private user: Record<string, any> = {};
  private rateLimit?: AuthFailure;
  constructor(private readonly username: string) {}
  ingest(payload: unknown) {
    const user = browserProfileUser(payload, this.username);
    if (user) {
      // Later partial responses must not erase fields obtained from a complete snapshot.
      for (const [key, value] of Object.entries(user)) if (value !== null && value !== undefined) this.user[key] = value;
    }
  }
  observe(page: Page) {
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.hostname === 'www.instagram.com' && response.status() === 429)
        this.rateLimit = new AuthFailure('instagram_rate_limited', undefined, false, retryAfterMs(response.headers()['retry-after']));
      if (url.hostname !== 'www.instagram.com' || !/graphql|\/api\/v1\//.test(url.pathname) ||
          !response.headers()['content-type']?.includes('json')) return;
      const task = response.json().then(data => { this.ingest(data); }).catch(() => undefined);
      this.pending.add(task);
      void task.finally(() => this.pending.delete(task));
    });
  }
  async readWhenReady(page: Page, timeoutMs = 20_000, pollMs = 500) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (this.rateLimit) throw this.rateLimit;
      const state = await pageAuthState(page);
      if (state.challenge) throw new AuthFailure('challenge_during_collection', state.challenge);
      if (state.login) throw new SessionExpired();
      try {
        const result = await this.read(page);
        if (this.rateLimit) throw this.rateLimit;
        return result;
      } catch (error) {
        if (!(error instanceof ContentUnavailable) || error.reason !== 'browser_profile_counts_not_exposed' || Date.now() >= deadline)
          throw error;
      }
      await page.waitForTimeout(Math.min(pollMs, Math.max(0, deadline - Date.now())));
    }
  }
  async read(page: Page) {
    await Promise.all([...this.pending]);
    for (const payload of await embeddedMediaData(page)) this.ingest(payload);
    const counts = profileCounts(this.user, this.username);
    if (counts.followers === null || counts.following === null) {
      if (new URL(page.url()).pathname.split('/')[1]?.toLowerCase() !== this.username.toLowerCase())
        throw new ContentUnavailable('browser_profile_redirected');
      const displayed = await page.evaluate(() => {
        const values: Array<string | null> = [null, null, null];
        for (const node of Array.from(document.querySelectorAll('span, a, button, li, div'))) {
          const match = (node.textContent || '').trim().match(/^([\d.,\s]+(?:mil|[kKmM])?)\s*(seguidores|followers|seguindo|following|publicações|posts)$/i);
          if (!match) continue;
          const kind = /seguidores|followers/i.test(match[2]) ? 0 : /seguindo|following/i.test(match[2]) ? 1 : 2;
          const exact = node.getAttribute('title') || node.querySelector('[title]')?.getAttribute('title');
          if (exact || values[kind] === null) values[kind] = exact || match[1];
        }
        return values;
      });
      if (counts.followers === null) this.user.follower_count = exactDisplayedCount(displayed[0]);
      if (counts.following === null) this.user.following_count = exactDisplayedCount(displayed[1]);
      if (this.user.media_count == null) this.user.media_count = exactDisplayedCount(displayed[2]);
      this.user.username = this.username;
    }
    const complete = profileCounts(this.user, this.username);
    if (complete.followers === null || complete.following === null)
      throw new ContentUnavailable('browser_profile_counts_not_exposed');
    return { user: this.user, counts: complete, details: profileDetails(this.user, this.username)! };
  }
  diagnostics() {
    return { fields: Object.keys(this.user), counts: profileCounts(this.user, this.username) };
  }
}
