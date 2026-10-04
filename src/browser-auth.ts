import type { BrowserContext, Page } from 'playwright';
import { detectChallenge, type ChallengeKind } from './challenge';
import { AuthFailure } from './auth-errors';
import { retryAfterMs } from './collection-pacing';

export type CaptchaHandler = (page: Page) => Promise<void>;
export const INSTAGRAM_ORIGIN = 'https://www.instagram.com';
export const pendingLoginPages = new WeakSet<Page>();

export async function dismissOptionalPrompts(page: Page): Promise<void> {
  for (let i = 0; i < 2; i++) {
    const later = page.getByRole('button', { name: /^(Not now|Agora não|Agora nao)$/i }).first();
    if (!(await later.isVisible().catch(() => false))) break;
    await later.click({ timeout: 3000 }).catch(() => undefined);
    await page.waitForTimeout(500);
  }
}

function navigationChanged(error: unknown): boolean {
  return error instanceof Error && /execution context was destroyed|cannot find context|most likely because of a navigation/i.test(error.message);
}

export async function hasSession(context: BrowserContext): Promise<boolean> {
  const now = Date.now() / 1000;
  return (await context.cookies(INSTAGRAM_ORIGIN)).some((cookie) =>
    cookie.name === 'sessionid' && !!cookie.value && (cookie.expires === -1 || cookie.expires > now));
}

export async function pageAuthState(page: Page): Promise<{
  challenge: ChallengeKind | null; login: boolean; rejected: boolean;
}> {
  const readSignals = () => page.evaluate(() => {
    return {
      text: document.body?.innerText?.slice(0, 8000) || '',
      captchaFrame: Array.from(document.querySelectorAll('iframe')).some((frame) =>
        frame.getClientRects().length > 0 && /(?:google\.com|recaptcha\.net)\/recaptcha\/|hcaptcha\.com/i.test(frame.src)),
      loginForm: Array.from(document.querySelectorAll('input[type="password"]')).some((node) => node.getClientRects().length > 0),
      verificationForm: Array.from(document.querySelectorAll('input[autocomplete="one-time-code"], input[name="verificationCode"], input[name="security_code"]'))
        .some(node => node.getClientRects().length > 0),
    };
  });
  let signals: Awaited<ReturnType<typeof readSignals>> | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { signals = await readSignals(); break; }
    catch (error) {
      if (!navigationChanged(error) || attempt === 2) throw error;
      await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => undefined);
      await page.waitForTimeout(500);
    }
  }
  if (!signals) throw new AuthFailure('page_not_ready');
  const url = new URL(page.url());
  return {
    challenge: detectChallenge(url.href, signals.text, signals.captchaFrame) ?? (signals.verificationForm ? 'verification' : null),
    login: url.origin !== INSTAGRAM_ORIGIN || /\/accounts\/login(?:\/|$)/.test(url.pathname) || signals.loginForm,
    rejected: /password (?:was |is )?incorrect|incorrect password|senha (?:está )?incorreta|senha errada|invalid credentials|couldn't find an account|não encontramos.*conta/i.test(signals.text),
  };
}

export async function resolvePageChallenge(page: Page, solve: CaptchaHandler): Promise<void> {
  const state = await pageAuthState(page);
  if (state.challenge === 'verification') throw new AuthFailure('identity_verification_required', 'verification', true);
  if (state.challenge === 'captcha') {
    await solve(page);
    // A checked widget is not proof of an authenticated Instagram session.
    for (let step = 0; step < 10; step++) {
      const after = await pageAuthState(page);
      if (after.challenge === 'verification') throw new AuthFailure('identity_verification_required', 'verification', true);
      if (!after.challenge) return;
      const next = page.getByRole('button', { name: /^(Continue|Continuar|Submit|Enviar|Next|Avançar)$/i }).first();
      if (await next.isVisible().catch(() => false)) await next.click({ timeout: 3000 }).catch(() => undefined);
      await page.waitForTimeout(1000);
    }
    throw new AuthFailure('captcha_not_accepted', 'captcha');
  }
}

export async function loginWithPassword(context: BrowserContext, credentials: { email: string; password: string }, solve: CaptchaHandler,
  onFailure?: (page: Page, stage: string) => Promise<void>): Promise<void> {
  const page = await context.newPage();
  let stage = 'navigation';
  let keepPage = false;
  let rateLimit: AuthFailure | undefined;
  page.on('response', response => {
    if (new URL(response.url()).origin === INSTAGRAM_ORIGIN && response.status() === 429)
      rateLimit = new AuthFailure('instagram_rate_limited', undefined, false, retryAfterMs(response.headers()['retry-after']));
  });
  try {
    const response = await page.goto(`${INSTAGRAM_ORIGIN}/accounts/login/`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    if (response?.status() === 429) throw new AuthFailure('instagram_rate_limited');
    if (response && response.status() >= 500) throw new AuthFailure('instagram_unavailable');
    await resolvePageChallenge(page, solve);
    const consent = page.getByRole('button', { name: /^(Allow all cookies|Permitir todos os cookies|Accept all cookies)$/i }).first();
    if (await consent.isVisible().catch(() => false)) await consent.click({ timeout: 3000 });
    // A remembered account or a delayed CAPTCHA can replace the form after navigation.
    // Keep inspecting during hydration instead of waiting blindly on a missing input.
    stage = 'form';
    for (let step = 0; step < 30; step++) {
      await resolvePageChallenge(page, solve);
      const state = await pageAuthState(page);
      if (!state.login && !state.challenge && await hasSession(context)) break;
      if (await page.locator('input[name="email"]:visible, input[name="username"]:visible').first().isVisible().catch(() => false)) break;
      const switchAccount = page.getByText(/^(Log into another account|Log in to another account|Switch accounts|Use another account|Use another profile|Add account|Add profile|Entrar em outra conta|Trocar de conta|Usar outro perfil|Adicionar conta|Adicionar perfil)$/i).first();
      if (await switchAccount.isVisible().catch(() => false)) await switchAccount.click({ timeout: 3000 });
      await page.waitForTimeout(500);
    }
    if ((await pageAuthState(page)).login || !(await hasSession(context))) {
      // Instagram serves both the older form and a Meta form with different input names.
      const email = page.locator('input[name="email"]:visible, input[name="username"]:visible').first();
      const password = page.locator('input[name="pass"]:visible, input[name="password"]:visible').first();
      stage = 'identifier';
      await email.fill(credentials.email, { timeout: 15_000 });
      stage = 'password';
      await password.fill(credentials.password, { timeout: 15_000 });
      stage = 'submit';
      await page.getByRole('button', { name: /^(Log in|Log In|Entrar|Iniciar sessão)$/i }).first().click({ timeout: 10_000 });
      stage = 'confirmation';
      let completed = false;
      for (let step = 0; step < 45; step++) {
        await page.waitForTimeout(1000);
        if (rateLimit) throw rateLimit;
        try {
          await resolvePageChallenge(page, solve);
          const state = await pageAuthState(page);
          if (state.rejected) throw new AuthFailure('credentials_rejected', undefined, true);
          if (!state.login && !state.challenge && await hasSession(context)) { completed = true; break; }
        } catch (error) { if (!navigationChanged(error)) throw error; }
      }
      if (!completed) {
        const state = await pageAuthState(page);
        if (!state.login && !(await hasSession(context)))
          throw new AuthFailure('login_confirmation_pending', 'verification', true);
        throw new AuthFailure('login_timeout');
      }
    }
    // Validate against Instagram, rather than accepting just the presence of a cookie.
    stage = 'verification';
    const home = await page.goto(`${INSTAGRAM_ORIGIN}/`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await resolvePageChallenge(page, solve);
    if (!home?.ok() || (await pageAuthState(page)).login || !(await hasSession(context))) {
      throw new AuthFailure('login_not_confirmed');
    }
    await dismissOptionalPrompts(page);
  } catch (error) {
    keepPage = error instanceof AuthFailure && !!error.challenge;
    if (keepPage) pendingLoginPages.add(page);
    await onFailure?.(page, stage).catch(() => undefined);
    if (error instanceof AuthFailure) throw error;
    throw new AuthFailure(`login_${stage}_unavailable`);
  } finally {
    if (!keepPage) await page.close().catch(() => undefined);
  }
}
