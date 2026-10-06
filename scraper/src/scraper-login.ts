import 'dotenv/config';
import { chromium } from 'patchright';
import { chromium as playwrightChromium, type BrowserContext } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { selectedLogin } from './instagram-logins';
import { waitForManualLogin } from './manual-login';
import { logger } from './logging';

async function login(): Promise<void> {
  const { index, options } = selectedLogin();
  await mkdir(options.profileDir, { recursive: true, mode: 0o700 });
  const context = await chromium.launchPersistentContext(options.profileDir, {
    headless: false, viewport: null, executablePath: playwrightChromium.executablePath(), proxy: options.proxy,
  });
  try {
    logger().info({ event: 'manual_login_waiting', login: index }, 'manual_login_waiting');
    await waitForManualLogin(context as unknown as BrowserContext, new AbortController().signal);
    await mkdir(dirname(options.sessionFile), { recursive: true });
    await writeFile(options.sessionFile, JSON.stringify(await context.storageState()), { mode: 0o600 });
    logger().info({ event: 'manual_login_completed', login: index }, 'manual_login_completed');
  } finally { await context.close(); }
}
void login().catch(error => {
  logger().error({ event: 'manual_login_failed', error }, 'manual_login_failed');
  process.exitCode = 1;
});
