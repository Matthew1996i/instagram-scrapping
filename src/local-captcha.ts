import type { Frame, Page } from 'playwright';
import { AuthFailure } from './auth-errors';

function recaptchaFrame(page: Page, kind: 'anchor' | 'bframe'): Frame | undefined {
  return page.frames().find((frame) => {
    try {
      const url = new URL(frame.url());
      return ['www.google.com', 'www.recaptcha.net', 'recaptcha.google.com'].includes(url.hostname) &&
        new RegExp(`/recaptcha/(?:api2|enterprise)/${kind}$`).test(url.pathname);
    } catch { return false; }
  });
}

export function validAudioUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password &&
      ['www.google.com', 'www.recaptcha.net', 'recaptcha.google.com'].includes(url.hostname) &&
      /^\/recaptcha\/(api2|enterprise)\/payload$/.test(url.pathname);
  } catch { return false; }
}

export async function transcribeAudio(endpoint: string, audio: Uint8Array): Promise<string> {
  try {
    const response = await fetch(`${endpoint.replace(/\/$/, '')}/transcribe`, {
      method: 'POST', headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from(audio), signal: AbortSignal.timeout(30_000), redirect: 'error',
    });
    if (!response.ok) throw new Error('unavailable');
    const data = await response.json() as { text?: unknown };
    if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 500) throw new Error('invalid');
    return data.text.trim();
  } catch {
    throw new AuthFailure('local_audio_unavailable', 'captcha');
  }
}

// Uses the audio challenge in the same browser/session; no token or credential is sent to a paid provider.
export async function solveLocalCaptcha(page: Page, endpoint?: string): Promise<void> {
  let stage = 'widget';
  try {
    let anchor: Frame | undefined;
    for (let step = 0; step < 60 && !anchor; step++) {
      anchor = recaptchaFrame(page, 'anchor');
      if (!anchor) await page.waitForTimeout(500);
    }
    if (!anchor) throw new AuthFailure('unsupported_captcha', 'captcha', true);
    stage = 'checkbox';
    const checkbox = anchor.locator('#recaptcha-anchor');
    if (await checkbox.getAttribute('aria-checked') === 'true') return;
    await checkbox.click({ timeout: 5000 });
    await page.waitForTimeout(1500);
    if (await checkbox.getAttribute('aria-checked') === 'true') return;
    if (!endpoint) throw new AuthFailure('local_audio_not_configured', 'captcha', true);
    stage = 'challenge_frame';
    let challenge: Frame | undefined;
    for (let step = 0; step < 10 && !challenge; step++) {
      challenge = recaptchaFrame(page, 'bframe');
      if (!challenge) await page.waitForTimeout(500);
    }
    if (!challenge) throw new AuthFailure('captcha_audio_unavailable', 'captcha');
    stage = 'audio_button';
    await challenge.locator('#recaptcha-audio-button').click({ timeout: 5000 });
    for (let attempt = 0; attempt < 2; attempt++) {
      if (await challenge.locator('.rc-doscaptcha-header-text').isVisible().catch(() => false)) {
        throw new AuthFailure('captcha_audio_blocked', 'captcha');
      }
      const source = challenge.locator('#audio-source');
      stage = 'audio_source';
      await source.waitFor({ state: 'attached', timeout: 8000 }).catch(async () => {
        if (await challenge!.locator('.rc-doscaptcha-header-text').isVisible().catch(() => false)) {
          throw new AuthFailure('captcha_audio_blocked', 'captcha');
        }
        throw new AuthFailure('captcha_audio_unavailable', 'captcha');
      });
      const url = await source.getAttribute('src');
      if (!url || !validAudioUrl(url)) throw new AuthFailure('captcha_audio_unavailable', 'captcha');
      const response = await page.context().request.get(url, { timeout: 15_000, maxRedirects: 0 });
      let bytes: Buffer;
      try {
        if (!response.ok() || Number(response.headers()['content-length'] || 0) > 4 * 1024 * 1024) {
          throw new AuthFailure('captcha_audio_download_failed', 'captcha');
        }
        bytes = await response.body();
        if (bytes.length > 4 * 1024 * 1024) throw new AuthFailure('captcha_audio_download_failed', 'captcha');
      } finally { await response.dispose(); }
      const text = await transcribeAudio(endpoint, bytes);
      stage = 'audio_response';
      await challenge.locator('#audio-response').fill(text, { timeout: 5000 });
      await challenge.locator('#recaptcha-verify-button').click({ timeout: 5000 });
      for (let step = 0; step < 10; step++) {
        await page.waitForTimeout(500);
        if (anchor.isDetached() || await checkbox.getAttribute('aria-checked') === 'true') return;
        if (await challenge.locator('.rc-audiochallenge-error-message').isVisible().catch(() => false)) break;
      }
      if (attempt === 0) await challenge.locator('#recaptcha-reload-button').click({ timeout: 5000 });
    }
    throw new AuthFailure('captcha_audio_rejected', 'captcha');
  } catch (error) {
    if (error instanceof AuthFailure) throw error;
    throw new AuthFailure(`captcha_${stage}_unavailable`, 'captcha');
  }
}
