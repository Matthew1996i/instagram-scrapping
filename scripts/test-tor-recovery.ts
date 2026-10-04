import 'dotenv/config';
import { HttpException } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { chromium } from 'patchright';
import { chromium as installedChromium } from 'playwright';
import { selectedLogin } from '../src/instagram-logins';
import { TorEgress } from '../src/tor-egress';
import { createLoginRequestGate } from '../src/login-request-gate';
import { BrowserProfileCapture } from '../src/browser-profile';
import { hasSession, pageAuthState } from '../src/browser-auth';
import { retryAfterMs } from '../src/collection-pacing';
import { AuthFailure } from '../src/auth-errors';
import { validateUsername } from '../src/config';
import { DatabaseService } from '../src/database.service';
import { object } from '../src/engagement-parser';

// One browser page through Tor using existing cookies. No password submission,
// no IP rotation, and no retry or cooldown reset on rejection.
async function main() {
  const { index, options } = selectedLogin({ ...process.env, TOR_MODE: 'always', TOR_LOGIN_INDEX: process.env.LOGIN_INDEX || '1' });
  if (!options.tor || !options.proxy) throw new Error('tor_not_configured');
  const username = validateUsername(process.argv[2] || 'ipr.blefaroplastia');
  await new TorEgress(options.tor, index).verify();
  const storage = JSON.parse(await readFile(options.sessionFile, 'utf8'));
  const coordination = await createLoginRequestGate(options.sessionFile, options.email,
    { ...process.env, REDIS_HOST: '127.0.0.1' });
  try {
    const metric = await coordination.gate.run('metrics', async () => {
      const browser = await chromium.launch({ headless: false,
        executablePath: installedChromium.executablePath(), proxy: options.proxy });
      try {
        // Check the actual browser route before loading any Instagram cookies.
        const clean = await browser.newContext();
        const check = await clean.newPage();
        const response = await check.goto('https://check.torproject.org/api/ip', { timeout: 30000 });
        const route = JSON.parse(await check.locator('body').innerText());
        if (!response?.ok() || route.IsTor !== true) throw new Error('browser_tor_not_verified');
        console.log(JSON.stringify({ event: 'tor_browser_verified', login: index }));
        await clean.close();
        const context = await browser.newContext({ storageState: storage });
        const page = await context.newPage();
        const capture = new BrowserProfileCapture(username);
        capture.observe(page as any);
        let limited: AuthFailure | undefined;
        page.on('response', r => {
          if (new URL(r.url()).hostname === 'www.instagram.com' && r.status() === 429)
            limited = new AuthFailure('instagram_rate_limited', undefined, false, retryAfterMs(r.headers()['retry-after']));
        });
        const result = await page.goto(`https://www.instagram.com/${username}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        const auth = await pageAuthState(page as any);
        console.log(JSON.stringify({ event: 'tor_browser_probe', login: index, status: result?.status(),
          username, challenge: auth.challenge, loginRequired: auth.login, rateLimited: !!limited,
          path: new URL(page.url()).pathname, ...capture.diagnostics() }));
        if (limited) throw limited;
        if (!result?.ok() || auth.challenge || auth.login || !(await hasSession(context as any)))
          throw new AuthFailure(auth.challenge ? 'identity_verification_required' : 'browser_session_rejected');
        const { user, counts } = await capture.readWhenReady(page as any);
        const after = await pageAuthState(page as any);
        if (limited) throw limited;
        if (after.challenge || after.login || !(await hasSession(context as any))) throw new AuthFailure('browser_session_rejected');
        return { username, capturedAt: new Date().toISOString(), ...counts,
          posts: user.media_count ?? object(user.edge_owner_to_timeline_media).count ?? null };
      } finally { await browser.close(); }
    }, false);
    if (process.env.TOR_PROBE_ONLY === 'true') {
      console.log(JSON.stringify({ event: 'tor_profile_read', login: index, ...metric }));
      return;
    }
    if (!process.env.MONGO_PASSWORD) throw new Error('local_database_unconfigured');
    process.env.MONGODB_URI = `mongodb://instagram:${encodeURIComponent(process.env.MONGO_PASSWORD)}@127.0.0.1:27017/instagram?authSource=admin`;
    process.env.MONGODB_DATABASE = 'instagram';
    const database = new DatabaseService();
    try {
      await database.onModuleInit();
      await database.saveProfileMetric(metric);
      console.log(JSON.stringify({ event: 'tor_metric_saved', login: index, ...metric }));
      const confirmed = await coordination.gate.confirmBrowserRecovery(metric.capturedAt);
      console.log(JSON.stringify({ event: 'tor_recovery_result', login: index, confirmed }));
    } finally { await database.onModuleDestroy(); await database.onApplicationShutdown(); }
  } finally { coordination.close(); }
}
void main().catch(error => {
  const body = error instanceof HttpException ? error.getResponse() as { reason?: string; nextRetryAt?: string } : null;
  console.error(JSON.stringify({ event: 'tor_recovery_failed', reason: body?.reason ??
    (error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'test_unavailable'),
    nextRetryAt: body?.nextRetryAt ?? null }));
  process.exitCode = 1;
});
