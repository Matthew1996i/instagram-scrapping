import 'dotenv/config';
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { selectedLogin } from '../src/instagram-logins';
import { detectChallenge } from '../src/challenge';

async function main(): Promise<void> {
  const { index, options } = selectedLogin();
  const sessionFile = options.sessionFile;
  const profileDir = resolve(process.env.BROWSER_PROFILE_DIR || `${options.profileDir}-manual`);
  await mkdir(dirname(sessionFile), { recursive: true });
  await mkdir(profileDir, { recursive: true, mode: 0o700 });
  const context = await chromium.launchPersistentContext(profileDir, {
    channel: 'chrome',
    headless: false,
    viewport: null,
    proxy: options.proxy,
    args: ['--start-maximized', '--no-first-run', '--no-default-browser-check'],
  });
  try {
    const page = await context.newPage();
    await page.goto('https://www.instagram.com/accounts/login/', { waitUntil: 'domcontentloaded' });
    console.log(`Log in to account ${index} and complete any security verification in the browser. Waiting up to 10 minutes.`);
    const deadline = Date.now() + 600_000;
    let verified = false;
    while (Date.now() < deadline) {
      const cookies = await context.cookies('https://www.instagram.com');
      const signals = await page.evaluate(() => ({
        text: document.body?.innerText?.slice(0, 8_000) || '',
        captchaFrame: Array.from(document.querySelectorAll('iframe')).some((frame) =>
          /captcha|recaptcha|hcaptcha/i.test(frame.src)),
      })).catch(() => ({ text: '', captchaFrame: false }));
      const challenge = detectChallenge(page.url(), signals.text, signals.captchaFrame);
      if (cookies.some((cookie) => cookie.name === 'sessionid' && cookie.value) &&
          !challenge && !page.url().includes('/accounts/login')) {
        verified = true;
        break;
      }
      await new Promise((done) => setTimeout(done, 2000));
    }
    if (!verified) {
      throw new Error('Login or verification was not completed within 10 minutes');
    }
    await writeFile(sessionFile, JSON.stringify(await context.storageState()), { mode: 0o600 });
    console.log(`Session saved to ${sessionFile}`);
  } finally {
    await context.close();
  }
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
