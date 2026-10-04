import 'dotenv/config';
import { chromium } from 'patchright';
import { chromium as installed } from 'playwright';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { selectedLogin } from '../src/instagram-logins';
import { validateUsername } from '../src/config';
import { pageAuthState, dismissOptionalPrompts } from '../src/browser-auth';

async function main() {
  const username = validateUsername(process.argv[2] || 'ipr__campinas');
  const { options } = selectedLogin();
  const browser = await chromium.launch({ headless: false, executablePath: installed.executablePath(),
    args: ['--start-maximized'] });
  const context = await browser.newContext({ storageState: JSON.parse(await readFile(options.sessionFile, 'utf8')),
    viewport: null });
  const page = await context.newPage();
  await page.bringToFront();
  let limited = false;
  let lastResponseAt = 0;
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.hostname !== 'www.instagram.com') return;
    if (response.status() === 429) limited = true;
    if (/graphql|\/api\/v1\//.test(url.pathname)) lastResponseAt = Date.now();
  });
  const directory = `data/browser-demo/${username}`;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await page.goto(`https://www.instagram.com/${username}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const auth = await pageAuthState(page as any);
  if (limited || auth.challenge || auth.login) throw new Error('browser_demo_authentication_required');
  await dismissOptionalPrompts(page as any);
  const known = new Set<string>();
  let stableBottom = 0;
  for (let step = 0; step < 100 && !limited; step++) {
    const state = await page.evaluate(() => ({
      links: Array.from(document.querySelectorAll<HTMLAnchorElement>('main a[href]')).map(a => a.getAttribute('href'))
        .filter((href): href is string => !!href && /^\/(?:[^/]+\/)?(?:p|reel)\/[\w-]+\//.test(href)),
      height: document.documentElement.scrollHeight,
      bottom: window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 20,
      loading: !!document.querySelector('main [role="progressbar"], main svg[aria-label="Loading..."], main svg[aria-label="Carregando..."]'),
    }));
    for (const link of state.links) known.add(link);
    await writeFile(`${directory}/checkpoint.json`, JSON.stringify({ url: page.url(), seenAt: new Date().toISOString(),
      step, links: [...known], loading: state.loading, atBottom: state.bottom }, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ event: 'visible_profile_scroll', step, discovered: known.size,
      atBottom: state.bottom, loading: state.loading }));
    stableBottom = state.bottom && !state.loading && Date.now() - lastResponseAt > 5000 ? stableBottom + 1 : 0;
    if (stableBottom >= 2) break;
    await page.mouse.wheel(0, 650);
    await page.waitForTimeout(2500);
  }
  if (limited) throw new Error('browser_demo_rate_limited');
  await page.screenshot({ path: `${directory}/profile-bottom.png` });
  const link = [...known][0];
  if (link) {
    await page.goto(`https://www.instagram.com${link}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    console.log(JSON.stringify({ event: 'visible_post_opened', path: link }));
    for (let step = 0; step < 10 && !limited; step++) {
      const more = page.getByRole('button', { name: /(?:load|view|ver|carregar|mostrar).*(?:more|mais).*(?:comment|coment)|(?:more comments|mais comentários)/i }).first();
      if (!await more.count() || !await more.isVisible()) break;
      await more.click();
      await page.waitForTimeout(10000);
      console.log(JSON.stringify({ event: 'visible_comments_expanded', step }));
    }
    await page.screenshot({ path: `${directory}/post-comments.png` });
  }
  console.log(JSON.stringify({ event: 'browser_demo_ready_for_inspection', discovered: known.size, rateLimited: limited }));
  // Keep the window available to the user; closing it ends the demonstration.
  await new Promise<void>(resolve => browser.on('disconnected', () => resolve()));
}
void main().catch(error => {
  console.error(JSON.stringify({ event: 'browser_demo_failed', reason:
    error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'demo_unavailable' }));
  process.exitCode = 1;
});
