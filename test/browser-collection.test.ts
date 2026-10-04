import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BrowserProfileCapture, browserProfileUser, exactDisplayedCount } from '../src/browser-profile';
import { InstagramService } from '../src/instagram.service';
import { ContentUnavailable } from '../src/instagram-content';

const user = { username: 'example', follower_count: 334012, following_count: 138,
  media_count: 1379, full_name: 'Example', biography: 'Profile' };
const authSignals = { text: '', captchaFrame: false, loginForm: false, verificationForm: false };
const pageFor = (payload: unknown) => ({
  url: () => 'https://www.instagram.com/example/',
  on: () => undefined, waitForTimeout: async () => undefined,
  evaluate: async (fn: any) => String(fn).includes('verificationForm') ? authSignals : [payload],
});

test('profile waits for delayed counters, but does not retry navigation or accept missing counts', async () => {
  const capture = new BrowserProfileCapture('example');
  const page = pageFor({ user });
  const original = capture.read.bind(capture);
  let reads = 0;
  capture.read = async p => {
    if (++reads < 3) throw new ContentUnavailable('browser_profile_counts_not_exposed');
    return original(p);
  };
  const result = await capture.readWhenReady(page as any);
  assert.equal(reads, 3);
  assert.equal(result.counts.followers, 334012);
  capture.read = async () => { throw new ContentUnavailable('browser_profile_counts_not_exposed'); };
  await assert.rejects(capture.readWhenReady(page as any, 0), /browser_profile_counts_not_exposed/);
});

test('rate limiting during hydration aborts immediately with Retry-After', async () => {
  const capture = new BrowserProfileCapture('example');
  const page = pageFor({ user });
  let listener: any;
  page.on = ((_event: string, callback: any) => { listener = callback; }) as any;
  capture.observe(page as any);
  listener({ url: () => 'https://www.instagram.com/graphql/query', status: () => 429,
    headers: () => ({ 'retry-after': '120' }) });
  await assert.rejects(capture.readWhenReady(page as any), (error: any) =>
    error.code === 'instagram_rate_limited' && error.retryAfterMs === 120_000);
});

test('browser profile finds exact counts in nested hydration and ignores the logged-in user', async () => {
  const payload = { viewer: { username: 'login', follower_count: 99999 }, require: [null, [
    { owner: { username: 'example' } }, { data: { user } }, { username: 'example' },
  ]] };
  assert.equal(browserProfileUser(payload, 'example')?.follower_count, 334012);
  const capture = new BrowserProfileCapture('example');
  capture.ingest(payload);
  capture.ingest({ user: { username: 'example', follower_count: null } });
  const result = await capture.read(pageFor({}) as any);
  assert.equal(result.counts.followers, 334012);
  assert.equal(result.counts.following, 138);
});

test('rounded labels are never recorded as exact follower counts', () => {
  for (const label of ['334 mil', '334K', '1.2M', '-1', '', '3.14']) assert.equal(exactDisplayedCount(label), null);
  for (const label of ['334.012', '334,012', '334012', '334 012']) assert.equal(exactDisplayedCount(label), 334012);
  assert.equal(exactDisplayedCount('0'), 0);
});

test('missing counts fail rather than persisting zeros or another account data', async () => {
  const capture = new BrowserProfileCapture('example');
  let evaluations = 0;
  const page = { url: () => 'https://www.instagram.com/example/', evaluate: async () => ++evaluations > 1
    ? ['334 mil', '138', '12'] : [{ user: { username: 'someone_else', follower_count: 1, following_count: 2 } }] };
  await assert.rejects(capture.read(page as any), /browser_profile_counts_not_exposed/);
});

test('metrics use the profile browser page with metrics priority and persist after session validation', async () => {
  const saved: any[] = [];
  const service = new InstagramService({ saveProfileMetric: async (metric: unknown) => saved.push(metric) } as any);
  (service as any).withPage = async (url: string, extract: any, observe: any, _retain: unknown, priority: string) => {
    assert.equal(url, 'https://www.instagram.com/example/');
    assert.equal(priority, 'metrics');
    const page = pageFor({ data: { user } });
    observe(page);
    const result = await extract(page);
    assert.equal(saved.length, 0, 'no metric before final authentication/rate-limit validation');
    return result;
  };
  const metric = await service.metrics('example');
  assert.equal(metric.followers, 334012);
  assert.equal(saved.length, 1);
  (service as any).withPage = async (_url: string, extract: any) => {
    await extract(pageFor({ data: { user } }));
    throw new Error('late browser 429');
  };
  await assert.rejects(service.metrics('example'));
  assert.equal(saved.length, 1);
});

test('media comes from the requested browser page and embedded data', async () => {
  const saved: any[] = [];
  const service = new InstagramService({ saveMedia: async (media: unknown) => saved.push(media) } as any);
  (service as any).withPage = async (url: string, extract: any) => {
    assert.equal(url, 'https://www.instagram.com/p/Example1/');
    return extract(pageFor({ items: [{ code: 'Example1', pk: '123', caption: { text: 'Caption' }, media_type: 1,
      image_versions2: { candidates: [{ url: 'https://example.invalid/image.jpg' }] } }] }));
  };
  const result = await service.media('Example1', 'post');
  assert.equal(result.caption, 'Caption');
  assert.equal(saved.length, 1);
});

test('profile scroll traverses known cards until the bottom without loading and the reported count is observed', async () => {
  const saved: any[] = []; let checkpoint: any = null; let scrolls = 0;
  const known = { shortcode: 'Known', type: 'post', url: 'https://www.instagram.com/p/Known/' };
  const service = new InstagramService({
    discoveredLinks: async () => [known], saveProfile: async (p: unknown) => saved.push(p),
    captureLinks: async () => undefined, pendingMapping: async () => [],
    collection: () => ({ findOne: async () => checkpoint,
      updateOne: async (_q: unknown, update: any) => { checkpoint = update.$set; } }),
  } as any);
  const page = { on: () => undefined, url: () => 'https://www.instagram.com/example/',
    waitForTimeout: async () => undefined, mouse: { wheel: async () => { scrolls++; } },
    locator: () => ({ getByRole: () => ({ first: () => ({ count: async () => 0 }) }) }),
    getByRole: () => ({ first: () => ({ isVisible: async () => false }) }),
    evaluate: async (fn: any, args: any) => {
      if (String(fn).includes('verificationForm')) return authSignals;
      if (typeof args === 'string') return {};
      if (String(fn).includes('script[type=')) return [{ user: { ...user, media_count: 2 } }];
      return { links: scrolls < 6 ? [known] : [known, { ...known, shortcode: 'New' }],
        bottom: scrolls >= 6, loading: scrolls === 6, scrollY: scrolls * 850 };
    },
  };
  (service as any).withPage = async (_url: string, extract: any, _observe: any, retain: any) => {
    const result = await extract(page); assert.equal(retain(result), false); return result;
  };
  const result = await service.profile('example', '50');
  assert.equal(scrolls, 7);
  assert.equal(result.discoveryComplete, true);
  assert.equal(result.discoveredCount, 2);
  assert.equal(checkpoint.complete, true);
  assert.deepEqual(checkpoint.seenShortcodes, ['Known', 'New']);
  assert.ok(saved.some(p => !p.discoveryComplete));
});

test('a pending mapping batch does not prevent discovery from reaching the next cards', async () => {
  let progress: any = null; let storedProfile: any = null; let scrolls = 0; let opened = 0;
  const restored: number[] = [];
  const links = ['Known', 'Pending'].map(shortcode => ({ shortcode, type: 'post', url: `https://www.instagram.com/p/${shortcode}/` }));
  const database = {
    discoveredLinks: async () => links, captureLinks: async () => undefined,
    pendingMapping: async (ids: string[]) => ids.filter(id => id === 'Pending'),
    saveProfile: async (profile: any) => { storedProfile = profile; },
    collection: (name: string) => ({ findOne: async () => name === 'profiles' ? storedProfile : progress,
      updateOne: async (_query: unknown, update: any) => { progress = update.$set; } }),
  };
  const service = new InstagramService(database as any);
  const page = { on: () => undefined, url: () => 'https://www.instagram.com/example/',
    waitForTimeout: async () => undefined, mouse: { wheel: async () => { scrolls++; } },
    locator: () => ({ getByRole: () => ({ first: () => ({ count: async () => 0 }) }) }),
    getByRole: () => ({ first: () => ({ isVisible: async () => false }) }),
    evaluate: async (fn: any, args: any) => String(fn).includes('verificationForm') ? authSignals : typeof args === 'number' ? (restored.push(args), undefined)
      : typeof args === 'string' ? {} : String(fn).includes('script[type=')
      ? [{ user: { ...user, media_count: 2 } }] : { links, bottom: scrolls > 0, loading: false, scrollY: scrolls * 850 },
  };
  (service as any).withPage = async (_url: string, extract: any, _observe: any, retain: any) => {
    opened++; const result = await extract(page); assert.equal(retain(result), false); return result;
  };
  const first = await service.profile('example');
  assert.deepEqual(first.discoveryBatch?.pendingShortcodes, ['Pending']);
  assert.equal(first.discoveryComplete, true);
  assert.equal(scrolls, 1);
  progress.scrollY = 1200;
  const final = await service.profile('example');
  assert.equal(final.discoveryComplete, true);
  assert.deepEqual(final.discoveryBatch?.pendingShortcodes, []);
  assert.equal(opened, 2);
  assert.deepEqual(restored, [], 'a completed checkpoint restarts at the top');
});

test('a completed checkpoint scans past known cards to find a newly published post', async () => {
  let progress: any = { complete: true, seenShortcodes: ['Known'], processedShortcodes: ['Known'],
    pendingShortcodes: [], scrollY: 1200 };
  const known = { shortcode: 'Known', type: 'post' as const, url: 'https://www.instagram.com/p/Known/' };
  const newcomer = { shortcode: 'New', type: 'post' as const, url: 'https://www.instagram.com/p/New/' };
  const saved: any[] = [];
  const service = new InstagramService({ discoveredLinks: async () => [known], captureLinks: async () => undefined,
    pendingMapping: async (ids: string[]) => ids.filter(id => id === 'New'),
    saveProfile: async (profile: unknown) => saved.push(profile),
    collection: () => ({ findOne: async () => progress,
      updateOne: async (_query: unknown, update: any) => { progress = update.$set; } }),
  } as any);
  const page = { on: () => undefined, url: () => 'https://www.instagram.com/example/',
    waitForTimeout: async () => undefined, mouse: { wheel: async () => undefined },
    locator: () => ({ getByRole: () => ({ first: () => ({ count: async () => 0 }) }) }),
    getByRole: () => ({ first: () => ({ isVisible: async () => false }) }),
    evaluate: async (fn: any, args: any) => String(fn).includes('verificationForm') ? authSignals :
      typeof args === 'number' ? assert.fail('a completed scan must restart at the top') :
      typeof args === 'string' ? {} : String(fn).includes('script[type=')
        ? [{ user: { ...user, media_count: 2 } }] : { links: [newcomer, known], bottom: true, loading: false, scrollY: 0 },
  };
  (service as any).withPage = async (_url: string, extract: any) => extract(page);
  const result = await service.profile('example');
  assert.equal(result.discoveredCount, 2);
  assert.equal(result.discoveryComplete, true);
  assert.deepEqual(result.discoveryBatch?.pendingShortcodes, ['New']);
  assert.deepEqual(progress.seenShortcodes, ['Known', 'New']);
  assert.equal(saved.length, 1);
});
