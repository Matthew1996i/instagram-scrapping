import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { hasSession, loginWithPassword } from '../src/browser-auth';
import { solveLocalCaptcha } from '../src/local-captcha';

async function browserFixture(t: TestContext, reject = false) {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ locale: 'en-US' });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'www.instagram.com') return route.abort();
    const action = reject ? "document.body.innerText='Sorry, your password was incorrect.'" :
      "document.cookie='sessionid=fixture; path=/; SameSite=Lax; Secure';location.href='/'";
    return route.fulfill({ contentType: 'text/html', body: url.pathname === '/accounts/login/' ?
      `<input name="email"><input name="pass" type="password"><div role="button" aria-label="Log In" onclick="${action}">Log In</div>` : '<h1>Authenticated fixture</h1>' });
  });
  return context;
}

test('browser submits the actual Meta form selectors and verifies the resulting session', async (t) => {
  const context = await browserFixture(t);
  await loginWithPassword(context, { email: 'fixture@example.invalid', password: 'not-a-real-password' }, async () => { throw new Error('unexpected CAPTCHA'); });
  assert.equal(await hasSession(context), true);
});

test('browser rejects incorrect credentials without returning the password', async (t) => {
  const context = await browserFixture(t, true);
  await assert.rejects(loginWithPassword(context, { email: 'fixture@example.invalid', password: 'never-display' }, async () => undefined), { message: 'credentials_rejected' });
  assert.equal(await hasSession(context), false);
});

test('relogin opens the credential form from a remembered-account screen', async (t) => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext();
  let submissions = 0;
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/done') { submissions++; await context.addCookies([{ name: 'sessionid', value: 'fixture-new', domain: '.instagram.com', path: '/', secure: true }]); }
    const body = url.pathname === '/accounts/login/' ? '<button onclick="location.href=\'/accounts/login/form\'">Use another profile</button>' :
      url.pathname === '/accounts/login/form' ? '<input name="email"><input name="pass" type="password"><button onclick="location.href=\'/done\'">Log In</button>' : '<h1>Authenticated fixture</h1>';
    await route.fulfill({ contentType: 'text/html', body });
  });
  await loginWithPassword(context, { email: 'fixture@example.invalid', password: 'test-only' }, async () => undefined);
  assert.equal(submissions, 1);
  assert.equal(await hasSession(context), true);
});

test('local audio challenge flow downloads audio, fills transcript and confirms the checkbox', async (t) => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext();
  let downloads = 0;
  t.mock.method(context.request, 'get', async (url: string) => {
    assert.match(url, /^https:\/\/www.google.com\/recaptcha\/api2\/payload/);
    downloads++;
    return { ok: () => true, headers: () => ({}), body: async () => Buffer.from('audio-fixture'), dispose: async () => undefined };
  });
  await context.route('**/*', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/payload')) { downloads++; return route.fulfill({ body: 'audio-fixture', contentType: 'audio/mpeg' }); }
    if (path.endsWith('/anchor')) return route.fulfill({ contentType: 'text/html', body:
      `<button id="recaptcha-anchor" aria-checked="false">Checkbox</button><script>addEventListener('message',()=>document.querySelector('button').setAttribute('aria-checked','true'))</script>` });
    if (path.endsWith('/bframe')) return route.fulfill({ contentType: 'text/html', body:
      `<button id="recaptcha-audio-button" onclick="document.querySelector('audio').id='audio-source'">Audio</button><audio src="https://www.google.com/recaptcha/api2/payload?p=fixture"></audio><input id="audio-response"><button id="recaptcha-verify-button" onclick="if(document.querySelector('input').value==='test phrase')parent.postMessage('solved','*')">Verify</button>` });
    return route.fulfill({ contentType: 'text/html', body:
      `<iframe id="anchor" src="https://www.google.com/recaptcha/api2/anchor?k=fixture"></iframe><iframe src="https://www.google.com/recaptcha/api2/bframe?k=fixture"></iframe><script>addEventListener('message',()=>document.querySelector('#anchor').contentWindow.postMessage('solved','*'))</script>` });
  });
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    assert.deepEqual(init.body, Buffer.from('audio-fixture'));
    return new Response(JSON.stringify({ text: 'test phrase' }), { status: 200 });
  });
  const page = await context.newPage();
  await page.goto('https://www.instagram.com/auth_platform/recaptcha/');
  await solveLocalCaptcha(page, 'http://local-transcriber');
  assert.ok(downloads >= 1);
  assert.equal(await page.frames().find((frame) => frame.url().includes('/anchor'))!.locator('#recaptcha-anchor').getAttribute('aria-checked'), 'true');
});
