import type { BrowserContext } from 'playwright';
import { AuthFailure } from './auth-errors';
import { hasSession, INSTAGRAM_ORIGIN, pageAuthState, pendingLoginPages } from './browser-auth';
import { retryAfterMs } from './collection-pacing';

// The operator completes challenges in the existing server browser. No password
// submission loop and no copying a second browser's device state over this one.
export async function waitForManualLogin(context: BrowserContext, signal: AbortSignal,
  timeoutMs = 600_000, pollMs = 1000, expectedUser?: string): Promise<void> {
  const previousUser = expectedUser ?? (await context.cookies(INSTAGRAM_ORIGIN)).find(cookie => cookie.name === 'ds_user_id')?.value;
  let page;
  for (const candidate of context.pages()) {
    if (new URL(candidate.url()).origin !== INSTAGRAM_ORIGIN) continue;
    if (pendingLoginPages.has(candidate) || (await pageAuthState(candidate)).challenge) { page = candidate; break; }
  }
  const retained = !!page;
  page ??= await context.newPage();
  let rateLimit: AuthFailure | undefined;
  page.on('response', response => {
    if (new URL(response.url()).origin === INSTAGRAM_ORIGIN && response.status() === 429)
      rateLimit = new AuthFailure('instagram_rate_limited', undefined, false, retryAfterMs(response.headers()['retry-after']));
  });
  try {
    if (!retained) {
      const response = await page.goto(`${INSTAGRAM_ORIGIN}/accounts/login/`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      if (response?.status() === 429) throw new AuthFailure('instagram_rate_limited');
    }
    await page.bringToFront();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (signal.aborted || page.isClosed()) throw new AuthFailure('manual_login_cancelled');
      if (rateLimit) throw rateLimit;
      const state = await pageAuthState(page);
      if (!state.login && !state.challenge && await hasSession(context)) {
        const response = await page.goto(`${INSTAGRAM_ORIGIN}/`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        if (response?.status() === 429) throw new AuthFailure('instagram_rate_limited');
        const verified = await pageAuthState(page);
        if (response?.ok() && !verified.login && !verified.challenge && await hasSession(context)) {
          const user = (await context.cookies(INSTAGRAM_ORIGIN)).find(cookie => cookie.name === 'ds_user_id')?.value;
          if (previousUser && user !== previousUser) throw new AuthFailure('manual_login_wrong_account');
          return;
        }
      }
      await page.waitForTimeout(pollMs);
    }
    throw new AuthFailure('manual_login_timeout');
  } finally { pendingLoginPages.delete(page); await page.close().catch(() => undefined); }
}
