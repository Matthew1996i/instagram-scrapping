import 'dotenv/config';
import { chromium } from 'patchright';
import { chromium as installedChromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { selectedLogin } from '../src/instagram-logins';
import { BrowserProfileCapture } from '../src/browser-profile';
import { browserProfileDetails } from '../src/browser-profile-details';
import { pageAuthState } from '../src/browser-auth';
import { validateUsername } from '../src/config';
import { DatabaseService } from '../src/database.service';
import { object } from '../src/engagement-parser';
import { createLoginRequestGate } from '../src/login-request-gate';

// Explicit, single-page diagnostic. Only a fresh, saved metric confirms recovery;
// never submits credentials, rotates IPs or retries after a rejected page.
async function main() {
  const { index, options } = selectedLogin();
  const username = validateUsername(process.argv[2] || 'ipr.blefaroplastia');
  const storage = JSON.parse(await readFile(options.sessionFile, 'utf8'));
  const context = await chromium.launchPersistentContext(`${options.profileDir}-probe`, {
    headless: false, executablePath: installedChromium.executablePath(), proxy: options.proxy,
    viewport: { width: 1365, height: 950 },
  });
  const database = new DatabaseService();
  try {
    await context.setStorageState(storage);
    const page = await context.newPage();
    const capture = new BrowserProfileCapture(username);
    capture.observe(page as any);
    let limited = false;
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.hostname === 'www.instagram.com' && response.status() >= 400) {
        console.log(JSON.stringify({ event: 'browser_response', status: response.status(), path: url.pathname }));
        if (response.status() === 429) limited = true;
      }
    });
    const response = await page.goto(`https://www.instagram.com/${username}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);
    const auth = await pageAuthState(page as any);
    console.log(JSON.stringify({ event: 'browser_probe', login: index, status: response?.status(),
      challenge: auth.challenge, loginRequired: auth.login, rateLimited: limited }));
    await page.screenshot({ path: '/tmp/instagram-browser-probe.png' });
    if (limited || auth.challenge || auth.login || !response?.ok()) throw new Error('browser_probe_rejected');
    let captured;
    try { captured = await capture.read(page as any); }
    catch (error) {
      console.log(JSON.stringify({ event: 'browser_extraction_diagnostic', ...capture.diagnostics(),
        counters: await page.evaluate(() => Array.from(document.querySelectorAll('[title], a[href*="followers"], a[href*="following"]'))
          .slice(0, 30).map(node => ({ tag: node.tagName, title: node.getAttribute('title'),
            href: node.getAttribute('href'), text: node.textContent?.slice(0, 100) }))) }));
      throw error;
    }
    const { user, counts } = captured;
    const metric = { username, capturedAt: new Date().toISOString(), ...counts,
      posts: user.media_count ?? object(user.edge_owner_to_timeline_media).count ?? null };
    if (!process.env.MONGO_PASSWORD) throw new Error('local_database_unconfigured');
    process.env.MONGODB_URI = `mongodb://instagram:${encodeURIComponent(process.env.MONGO_PASSWORD)}@127.0.0.1:27017/instagram?authSource=admin`;
    process.env.MONGODB_DATABASE = 'instagram';
    await database.onModuleInit();
    await database.saveProfileMetric(metric);
    const existing = await database.collection('profiles').findOne({ username });
    const details = await browserProfileDetails(page as any, username);
    if (existing) await database.saveProfile({ ...existing, ...details,
      username, url: `https://www.instagram.com/${username}/`, title: existing.title ?? null,
      description: details.description ?? existing.description ?? null,
      imageUrl: details.imageUrl ?? existing.imageUrl ?? null, links: existing.links ?? [],
      counts: { ...counts, posts: metric.posts }, fetchedAt: metric.capturedAt });
    console.log(JSON.stringify({ event: 'browser_metric_saved', login: index, ...metric }));
    const coordination = await createLoginRequestGate(options.sessionFile, options.email,
      { ...process.env, REDIS_HOST: '127.0.0.1' });
    try { await coordination.gate.confirmBrowserRecovery(metric.capturedAt); }
    finally { coordination.close(); }
  } finally {
    await context.close();
    await database.onModuleDestroy();
    await database.onApplicationShutdown();
  }
}
void main().catch(error => {
  console.error(JSON.stringify({ event: 'browser_test_failed', reason:
    error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'browser_test_unavailable' }));
  process.exitCode = 1;
});
