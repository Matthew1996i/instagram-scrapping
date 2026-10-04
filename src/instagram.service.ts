import { browserProfileDetails } from './browser-profile-details';
import {
  BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException,
} from '@nestjs/common';
import type { Page } from 'playwright';
import { AsyncLocalStorage } from 'node:async_hooks';
import { positiveInteger, validateShortcode, validateUsername } from './config';
import { logger as structuredLogger } from './logging';
import { configuredLogins, loginAvailable, LoginRotation } from './instagram-logins';
import { createLoginRequestGate } from './login-request-gate';
import { TorEgress } from './tor-egress';
import { BrowserProfileCapture } from './browser-profile';
import { INSTAGRAM_WEB_APP_ID } from './instagram-http';
import { InstagramSession } from './instagram-session';
import { AuthFailure, SessionExpired } from './auth-errors';
import { extractHomeFeedLinks, shortcodeToMediaId } from './media-parser';
import type { Account, CollectionCoverage, Comment, CommentsResult, LikesResult, Media, MediaAnalysis, Profile } from './instagram.types';
import { extractMedia, object, parseAccount, parseComment, parseComments } from './engagement-parser';
import { ContentUnavailable, embeddedMediaData, instagramJson, type InstagramTransport } from './instagram-content';
import { DatabaseService } from './database.service';
import { dismissOptionalPrompts } from './browser-auth';
import { pace } from './collection-pacing';
import { CollectionPacer } from './collection-pacing';
import { profileCounts, profileDetails, profileUser, relationshipAccounts, type RelationshipDirection } from './social-graph';

@Injectable()
export class InstagramService implements OnModuleInit, OnModuleDestroy {
  private readonly loginOptions = configuredLogins();
  private readonly options = this.loginOptions[0];
  private readonly pacer = new CollectionPacer(this.options.delayMs);
  private readonly session = new InstagramSession({ ...this.options, account: 'login_1' }, {}, this.pacer);
  private readonly loginContext = new AsyncLocalStorage<number>();
  private readonly rotation = new LoginRotation();
  private readonly retainedLogins = new Map<string, number>();
  private readonly loggedLoginStates = new Map<number, string>();
  private readonly logins: Array<{ session: InstagramSession; coordination: Awaited<ReturnType<typeof createLoginRequestGate>> }> = [];
  private readonly accountContext = new AsyncLocalStorage<string>();
  private readonly logger = new Logger(InstagramService.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly database: DatabaseService) {}

  private coordination?: Awaited<ReturnType<typeof createLoginRequestGate>>;

  async onModuleInit(): Promise<void> {
    try {
      for (const [index, options] of this.loginOptions.entries()) {
        const coordination = await createLoginRequestGate(options.sessionFile, options.email);
        const session = index === 0 ? this.session : new InstagramSession({ ...options, account: `login_${index + 1}` });
        session.setRequestGate(coordination.gate);
        if (options.tor) {
          const egress = new TorEgress(options.tor, index + 1);
          coordination.gate.setOnRateLimited(async () => {
            if (await session.enableTorFallback()) return;
            await session.resetTransport();
            await egress.rotate();
          });
          // Upgrade already-limited accounts without clearing their saved deadline.
          const shared = await coordination.gate.status();
          if (shared.lastError === 'instagram_rate_limited') await session.enableTorFallback();
          this.logger.log(`Instagram login ${index + 1}: Tor ${options.tor.mode} configured`);
        }
        this.logins.push({ session, coordination });
        if (!index) this.coordination = coordination;
      }
    } catch (error) {
      for (const login of this.logins) login.coordination.close();
      throw error;
    }
    this.logger.log(`Instagram login rotation: ${this.logins.length} configured`);
    if (process.env.COLLECTION_ENABLED === 'false') return;
    const maintain = () => {
      for (const [index, login] of this.logins.entries()) void login.session.maintain().catch(() => {
        this.logger.warn(`Instagram login ${index + 1}: ${login.session.status().lastError || 'unavailable'}`);
      });
    };
    this.timer = setInterval(maintain, 30_000);
    this.timer.unref();
    maintain();
  }

  private async withSession<T>(priority: 'metrics' | 'collection', operation: (session: InstagramSession) => Promise<T>) {
    const assigned = this.loginContext.getStore();
    if (assigned !== undefined) return operation(this.logins[assigned]?.session ?? this.session);
    if (!this.logins.length) return operation(this.session);
    const index = this.rotation.choose(await this.loginStatuses(), priority);
    this.logger.log(`Instagram ${priority} task for ${this.accountContext.getStore() ?? 'default'} assigned to login-${index + 1}`);
    return this.loginContext.run(index, () => operation(this.logins[index].session));
  }

  private async withPage<T>(url: string, extract: (page: Page) => Promise<T>, observe?: (page: Page) => void,
    retainPage?: (result: T) => boolean, priority: 'metrics' | 'collection' = 'collection'): Promise<T> {
    const run = () => this.withSession(priority, session => {
      const index = this.loginContext.getStore();
      if (retainPage && index !== undefined) this.retainedLogins.set(url, index);
      const retain = retainPage ? (result: T) => {
        const keep = retainPage(result);
        if (!keep) this.retainedLogins.delete(url);
        return keep;
      } : undefined;
      return session.run(url, extract, observe, retain, priority, this.accountContext.getStore() ?? '');
    });
    const owner = retainPage ? this.retainedLogins.get(url) : undefined;
    if (owner !== undefined) {
      const statuses = await this.loginStatuses();
      if (statuses[owner] && loginAvailable(statuses[owner], priority))
        return this.loginContext.run(owner, run);
      this.retainedLogins.delete(url);
    }
    return run();
  }

  runForAccount<T>(account: string | undefined, operation: () => Promise<T>,
    priority: 'metrics' | 'collection' = 'collection'): Promise<T> {
    const run = () => this.withSession(priority, () => operation());
    return account ? this.accountContext.run(validateUsername(account), run) : run();
  }

  private parseLimit(raw: string | undefined, fallback: number, maximum = 200): number {
    const limit = raw === undefined ? fallback : Number(raw);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximum) {
      throw new BadRequestException(`limit must be an integer from 1 to ${maximum}`);
    }
    return limit;
  }

  private async scrollForMore(page: Page, count: () => number, limit: number, pending: Array<Promise<void>>,
    scan?: () => Promise<void>, maxSteps = 40, shouldYield?: () => boolean): Promise<boolean> {
    let previous = count();
    let unchanged = 0;
    for (let step = 0; step < maxSteps && count() < limit; step++) {
      const response = page.waitForEvent('response', { timeout: 3000,
        predicate: item => /^(\/api\/graphql|\/graphql\/query|\/api\/v1\/users\/web_profile_info\/)/
          .test(new URL(item.url()).pathname) }).catch(() => null);
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
      await response;
      await scan?.();
      await Promise.all(pending);
      const current = count();
      unchanged = current === previous ? unchanged + 1 : 0;
      previous = current;
      if (shouldYield?.()) return true;
      if (unchanged >= 5) break;
    }
    return false;
  }

  async profile(rawUsername: string, rawLimit?: string): Promise<Profile> {
    const username = validateUsername(rawUsername);
    this.parseLimit(rawLimit, 50, 2000);
    const capture = new BrowserProfileCapture(username);
    const known = new Map((await this.database.discoveredLinks(username)).map(link => [link.shortcode, link]));
    const progress = this.database.collection<{ _id: string; complete?: boolean; seenShortcodes?: string[]; pendingShortcodes?: string[]; processedShortcodes?: string[]; scrollY?: number; updatedAt?: string }>('profile_discovery_progress');
    const previous = await progress.findOne({ _id: username });
    if (previous?.pendingShortcodes?.length) {
      const waiting = await this.database.pendingMapping(previous.pendingShortcodes, previous.updatedAt);
      const stored = await this.database.collection('profiles').findOne({ _id: username } as any);
      if (waiting.length && stored) return { ...stored, discoveryBatch: { pendingShortcodes: waiting, observedAt: new Date().toISOString() } } as unknown as Profile;
    }
    const seen = new Set(previous?.complete && !previous.pendingShortcodes?.length ? [] : previous?.seenShortcodes ?? []);
    const processed = new Set(previous?.complete && !previous.pendingShortcodes?.length ? [] : previous?.processedShortcodes ?? []);
    for (const shortcode of previous?.pendingShortcodes ?? []) processed.add(shortcode);
    let pendingShortcodes: string[] = [];
    const observed = new Map<string, Media>();
    const pending: Promise<void>[] = [];
    let complete = false;
    return this.withPage(`https://www.instagram.com/${username}/`, async page => {
      await page.waitForTimeout(1500);
      await dismissOptionalPrompts(page);
      if (previous?.scrollY && previous.scrollY > 0) {
        await page.evaluate(target => {
          if (window.scrollY + window.innerHeight < target) window.scrollTo(0, target);
        }, previous.scrollY);
        await page.waitForTimeout(900);
      }
      const { user, counts, details: capturedDetails } = await capture.readWhenReady(page);
      const displayedDetails = await browserProfileDetails(page, username);
      const details = { ...capturedDetails, imageUrl: null as string | null, ...displayedDetails };
      for (const payload of await embeddedMediaData(page))
        for (const media of extractMedia(payload)) observed.set(media.shortcode, media);
      const posts = user.media_count ?? object(user.edge_owner_to_timeline_media).count ?? null;
      const snapshot = (): Profile => ({ username, url: `https://www.instagram.com/${username}/`,
        title: details.fullName || username, description: details.biography, ...details,
        counts: { ...counts, posts }, links: [...known.values()].sort((a, b) =>
          (b.preview?.publishedAt ?? '').localeCompare(a.preview?.publishedAt ?? '')),
        discoveredCount: known.size, discoveryComplete: complete,
        discoveryBatch: { pendingShortcodes, observedAt: new Date().toISOString() }, fetchedAt: new Date().toISOString() });
      // Retain the actual browser tab between tasks. Known cards are traversed, never treated as the end.
      for (let step = 0; step < 8; step++) {
        await Promise.all(pending.splice(0));
        const state = await page.evaluate(() => ({
          links: Array.from(document.querySelectorAll<HTMLAnchorElement>('main a[href]')).flatMap(a => {
            const match = (a.getAttribute('href') || '').match(/^\/(?:[^/]+\/)?(p|reel)\/([A-Za-z0-9_-]+)\//);
            return match ? [{ shortcode: match[2], type: match[1] === 'reel' ? 'reel' as const : 'post' as const,
              url: `https://www.instagram.com/${match[1]}/${match[2]}/` }] : [];
          }),
          bottom: window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 20,
          loading: !!document.querySelector('main [role="progressbar"], main svg[aria-label="Loading..."], main svg[aria-label="Carregando..."]'),
          scrollY: window.scrollY,
        }));
        const links: Profile['links'] = state.links.map(link => {
          const media = observed.get(link.shortcode);
          return media ? { ...link, preview: { imageUrl: media.imageUrl, caption: media.caption ?? null,
            publishedAt: media.publishedAt, metrics: media.metrics ?? null } } : link;
        });
        for (const link of links) { seen.add(link.shortcode); known.set(link.shortcode, { ...known.get(link.shortcode), ...link }); }
        await this.database.captureLinks(links, `profile:${username}`);
        // No spinner alone is not proof. Require all reported cards to have been observed as well.
        complete = state.bottom && !state.loading && Number.isSafeInteger(posts) && seen.size >= posts;
        const candidates = links.map(link => link.shortcode).filter(shortcode => !processed.has(shortcode));
        const unresolved = await this.database.pendingMapping(candidates);
        pendingShortcodes = unresolved.slice(0, 10);
        for (const shortcode of candidates) if (!unresolved.includes(shortcode)) processed.add(shortcode);
        await this.database.saveProfile(snapshot());
        await progress.updateOne({ _id: username }, { $set: { complete, transport: 'browser-scroll',
          seenShortcodes: [...seen], processedShortcodes: [...processed], pendingShortcodes, scrollY: state.scrollY, updatedAt: new Date().toISOString() } }, { upsert: true });
        if (complete || pendingShortcodes.length) break;
        await pace(page);
        await page.mouse.wheel(0, 850);
        await page.waitForTimeout(2500);
      }
      return snapshot();
    }, page => {
      capture.observe(page);
      page.on('response', response => {
        const url = new URL(response.url());
        if (url.hostname !== 'www.instagram.com' || !/graphql|\/api\/v1\//.test(url.pathname) ||
            !response.headers()['content-type']?.includes('json')) return;
        pending.push(response.json().then(payload => {
          for (const media of extractMedia(payload)) observed.set(media.shortcode, media);
        }).catch(() => undefined));
      });
    }, result => !result.discoveryComplete || !!result.discoveryBatch?.pendingShortcodes.length);
  }

  async metrics(rawUsername: string) {
    const username = validateUsername(rawUsername);
    const capture = new BrowserProfileCapture(username);
    return this.withPage(`https://www.instagram.com/${username}/`, async page => {
      const { user, counts } = await capture.readWhenReady(page);
      return { username, capturedAt: new Date().toISOString(), ...counts,
        posts: user.media_count ?? object(user.edge_owner_to_timeline_media).count ?? null };
    }, page => capture.observe(page), undefined, 'metrics').then(async metric => {
      // Persist only after the session has checked the page for 429/login/challenge.
      await this.database.saveProfileMetric(metric);
      return metric;
    });
  }

  async relationships(rawUsername: string) {
    const username = validateUsername(rawUsername);
    const limit = Math.min(1000, positiveInteger(process.env.SOCIAL_GRAPH_LIMIT, 200, 'SOCIAL_GRAPH_LIMIT'));
    const counts: Record<RelationshipDirection, number | null> = { followers: null, following: null };
    const found: Record<RelationshipDirection, Map<string, Account>> = {
      followers: new Map(), following: new Map(),
    };
    const pending: Array<Promise<void>> = [];
    let direction: RelationshipDirection | null = null;
    const result = await this.withPage(`https://www.instagram.com/${username}/`, async page => {
      await page.waitForTimeout(1600);
      await Promise.all(pending.splice(0));
      const status: Record<RelationshipDirection, 'complete' | 'partial' | 'unavailable'> = {
        followers: 'unavailable', following: 'unavailable',
      };
      for (const kind of ['followers', 'following'] as const) {
        direction = kind;
        const link = page.locator(`a[href*="/${kind}/"]`).first();
        const label = kind === 'followers' ? /seguidores|followers/i : /seguindo|following/i;
        const trigger = await link.count() ? link : page.getByText(label).first();
        if (!await trigger.count()) { direction = null; continue; }
        const countSpan = trigger.locator('span[title]').first();
        const displayed = await countSpan.count() ? await countSpan.getAttribute('title') : null;
        if (counts[kind] === null && displayed && /^[\d.,\s]+$/.test(displayed))
          counts[kind] = Number(displayed.replace(/\D/g, ''));
        if (counts[kind] === 0) { status[kind] = 'complete'; direction = null; continue; }
        try {
          await trigger.click();
          await page.locator('[role="dialog"]').first().waitFor({ state: 'visible', timeout: 5000 });
          let unchanged = 0;
          for (let step = 0; step < 30 && found[kind].size < limit && unchanged < 4; step++) {
            const before = found[kind].size;
            await page.waitForTimeout(900);
            await Promise.all(pending.splice(0));
            const fromDom = await page.locator('[role="dialog"]').first().evaluate(dialog =>
              Array.from(dialog.querySelectorAll<HTMLAnchorElement>('a[href]')).flatMap(anchor => {
                const match = anchor.getAttribute('href')?.match(/^\/([A-Za-z0-9._]{1,30})\/?$/);
                return match ? [match[1]] : [];
              }));
            for (const name of fromDom) if (name.toLowerCase() !== username && !found[kind].has(name.toLowerCase()))
              found[kind].set(name.toLowerCase(), { instagramId: null, username: name.toLowerCase(),
                url: `https://www.instagram.com/${name.toLowerCase()}/`, fullName: null,
                profilePictureUrl: null, isVerified: null, isPrivate: null });
            await pace(page);
            await page.locator('[role="dialog"]').first().evaluate(dialog => {
              const scrollable = [dialog, ...Array.from(dialog.querySelectorAll<HTMLElement>('*'))]
                .filter(node => node.scrollHeight > node.clientHeight + 20)
                .sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0];
              if (scrollable) scrollable.scrollTop = scrollable.scrollHeight;
            });
            await page.waitForTimeout(900);
            await Promise.all(pending.splice(0));
            unchanged = found[kind].size === before ? unchanged + 1 : 0;
          }
          await Promise.all(pending.splice(0));
          status[kind] = counts[kind] !== null && found[kind].size === counts[kind] ? 'complete'
            : found[kind].size ? 'partial' : 'unavailable';
        } catch { status[kind] = found[kind].size ? 'partial' : 'unavailable'; }
        finally { await page.keyboard.press('Escape').catch(() => undefined); direction = null; }
      }
      return status;
    }, page => page.on('response', response => {
      const url = new URL(response.url());
      if (url.hostname !== 'www.instagram.com' || (!url.pathname.includes('graphql') && !url.pathname.includes('/api/v1/'))) return;
      pending.push(response.json().catch(() => null).then(payload => {
        const n = profileCounts(payload, username);
        if (n.followers !== null) counts.followers = n.followers;
        if (n.following !== null) counts.following = n.following;
        if (!direction) return;
        const operation = response.request().postData() || '';
        const structured = payload && typeof payload === 'object' && 'data' in payload;
        if (!structured && !/friendships|followers|following|followed_by|edge_follow/i.test(url.pathname + operation)) return;
        for (const account of relationshipAccounts(payload, direction)) {
          found[direction].set(account.username, account);
        }
      }));
    }));
    const capturedAt = new Date().toISOString();
    for (const kind of ['followers', 'following'] as const)
      await this.database.saveRelationshipCapture({ username, direction: kind,
        reportedCount: counts[kind], accounts: [...found[kind].values()].slice(0, limit),
        complete: result[kind] === 'complete', status: result[kind], capturedAt });
    return { username, followers: { reportedCount: counts.followers, observedCount: found.followers.size,
      status: result.followers }, following: { reportedCount: counts.following,
      observedCount: found.following.size, status: result.following } };
  }

  async feed(rawLimit?: string): Promise<{ links: Profile['links']; fetchedAt: string; partial: true }> {
    const limit = this.parseLimit(rawLimit, 50);
    const networkLinks: Profile['links'] = [];
    const seen = new Set<string>();
    const responseTasks: Array<Promise<void>> = [];
    let captureError: unknown;
    const result = await this.withPage('https://www.instagram.com/', async (page) => {
      await page.waitForTimeout(2500);
      await dismissOptionalPrompts(page);
      const scan = async () => {
        // The first feed page may be server-rendered and never emit a feed GraphQL response.
        const links = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'))
          .map(a => a.getAttribute('href') || '')
          .filter(href => /^\/(p|reel)\/[A-Za-z0-9_-]+\/?(?:\?.*)?$/.test(href))
          .map(href => {
            const match = href.match(/^\/(p|reel)\/([A-Za-z0-9_-]+)/)!;
            return { shortcode: match[2], type: match[1] === 'reel' ? 'reel' as const : 'post' as const,
              url: `https://www.instagram.com/${match[1]}/${match[2]}/` };
          }));
        const fresh = links.filter(link => !seen.has(link.shortcode)).slice(0, Math.max(0, limit - seen.size));
        for (const link of fresh) seen.add(link.shortcode);
        networkLinks.push(...fresh);
        await this.database.captureLinks(fresh, 'feed');
      };
      await scan();
      await Promise.all(responseTasks);
      await this.scrollForMore(page, () => new Set(networkLinks.map(item => item.shortcode)).size, limit, responseTasks, scan);
      if (captureError) throw captureError;
      const links = Array.from(new Map(networkLinks.map((item) => [item.shortcode, item])).values()).slice(0, limit);
      return { links, fetchedAt: new Date().toISOString(), partial: true as const };
    }, (page) => {
      page.on('response', (response) => {
        const path = new URL(response.url()).pathname;
        if (!/^(\/api\/graphql|\/graphql\/query)$/.test(path)) return;
        responseTasks.push(response.json().catch(() => null).then(async (payload: unknown) => {
          const links = extractHomeFeedLinks(payload);
          const fresh = links.filter(link => !seen.has(link.shortcode)).slice(0, Math.max(0, limit - seen.size));
          for (const link of fresh) seen.add(link.shortcode);
          networkLinks.push(...fresh);
          await this.database.captureLinks(fresh, 'feed');
        }).catch((error) => { captureError = error; }));
      });
    });
    result.links=await this.database.visibleLinks(result.links);
    await this.database.saveFeed(result.links);
    return result;
  }

  private async mediaPage<Result>(rawShortcode: string, type: 'post' | 'reel',
    collect: (api: InstagramTransport, appId: string | undefined, media: Media) => Promise<Result>): Promise<Result> {
    const shortcode = validateShortcode(rawShortcode);
    const observed = new Map<string, Media>();
    const pending: Promise<void>[] = [];
    return this.withPage(`https://www.instagram.com/${type === 'reel' ? 'reel' : 'p'}/${shortcode}/`, async page => {
      const readLoadedMedia = async () => {
        await Promise.all(pending);
        for (const payload of await embeddedMediaData(page))
          for (const media of extractMedia(payload, shortcode)) observed.set(media.shortcode, media);
      };
      await readLoadedMedia();
      if (!observed.has(shortcode)) {
        await page.waitForTimeout(1500);
        await readLoadedMedia();
      }
      const exposed = observed.get(shortcode);
      if (!exposed) throw new ContentUnavailable('browser_media_not_exposed');
      const media: Media = { ...exposed, type: exposed.type === 'reel' ? 'reel' : type, fetchedAt: new Date().toISOString() };
      await this.database.saveMedia(media);
      return collect(page, INSTAGRAM_WEB_APP_ID, media);
    }, page => page.on('response', response => {
      const url = new URL(response.url());
      if (url.hostname !== 'www.instagram.com' || !/graphql|\/api\/v1\//.test(url.pathname) ||
          !response.headers()['content-type']?.includes('json')) return;
      pending.push(response.json().then(payload => {
        for (const media of extractMedia(payload, shortcode)) observed.set(media.shortcode, media);
      }).catch(() => undefined));
    }));
  }

  async searchTerm(id: string, rawLimit?: string) {
    if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))throw new BadRequestException('Invalid term ID');
    const row=await this.database.collection('monitors').findOne({kind:'term',id});
    if(!row?.enabled)return {status:'disabled',links:[],partial:false};
    const limit=this.parseLimit(rawLimit,50);const links=new Map<string,Profile['links'][number]>();
    const pending:Promise<void>[]=[];let captureError:unknown;
    const hashtag=row.search_type==='hashtag';
    const path=hashtag?`/explore/tags/${encodeURIComponent(row.term.slice(1))}/`:'/explore/search/keyword/';
    const url=`https://www.instagram.com${path}${hashtag?'':`?q=${encodeURIComponent(row.term)}`}`;
    let result:{status:string;links:Profile['links'];partial:boolean;reason:string|null};
    try {
      result=await this.withPage(url,async page=>{
        await page.waitForTimeout(3500);await dismissOptionalPrompts(page);
        const unavailable=await page.evaluate(()=>/sorry, this page isn't available|page isn't available|página não está disponível/i.test(document.body.innerText));
        if(unavailable||!new URL(page.url()).pathname.startsWith(path))return {status:'unavailable',links:[],partial:true,reason:hashtag?'hashtag_search_not_exposed':'keyword_search_not_exposed'};
        const scan=async()=>{
          const found=await page.evaluate(()=>Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).map(a=>a.getAttribute('href')||'')
            .filter(h=>/^\/(p|reel)\/[A-Za-z0-9_-]+\/?(?:\?.*)?$/.test(h)).map(h=>{const m=h.match(/^\/(p|reel)\/([A-Za-z0-9_-]+)/)!;
              return{shortcode:m[2],type:m[1]==='reel'?'reel' as const:'post' as const,url:`https://www.instagram.com/${m[1]}/${m[2]}/`};}));
          const fresh=found.filter(item=>!links.has(item.shortcode)).slice(0,Math.max(0,limit-links.size));
          for(const item of fresh)links.set(item.shortcode,item);
          await this.database.captureLinks(fresh,`term:${id}`);
        };
        await scan();await this.scrollForMore(page,()=>links.size,limit,pending,scan);await Promise.all(pending);if(captureError)throw captureError;
        return {status:links.size?'partial':'unavailable',links:[...links.values()].slice(0,limit),partial:true,
          reason:links.size?'instagram_ranked_results':'no_results_or_search_not_exposed'};
      },page=>page.on('response',response=>{
        const u=new URL(response.url());if(u.hostname!=='www.instagram.com'||(!u.pathname.includes('graphql')&&!u.pathname.startsWith('/api/v1/')))return;
        const operation=new URLSearchParams(response.request().postData()||'').get('fb_api_req_friendly_name')||'';
        if(!u.pathname.includes('/fbsearch/')&&!u.pathname.includes('/tags/')&&!/search|keyword|hashtag/i.test(operation))return;
        pending.push(response.json().catch(()=>null).then(async payload=>{
          const media=extractMedia(payload);const fresh=media.filter(item=>!links.has(item.shortcode))
            .slice(0,Math.max(0,limit-links.size));
          for(const item of fresh){links.set(item.shortcode,item);await this.database.saveMedia(item);}
          await this.database.captureLinks(fresh,`term:${id}`);
        }).catch(error=>{captureError=error;}));
      }));
    }catch(error){if(!(error instanceof NotFoundException))throw error;result={status:'unavailable',links:[],partial:true,reason:'keyword_search_not_exposed'};}
    await this.database.collection('monitors').updateOne({kind:'term',id},{$set:{last_scanned_at:new Date().toISOString(),
      last_search_status:result.status,last_search_error:result.reason}});
    result.links=await this.database.visibleLinks(result.links);
    return result;
  }

  async media(rawShortcode: string, type: 'post' | 'reel'): Promise<Media> {
    return this.mediaPage(rawShortcode, type, async (_page, _appId, media) => media);
  }

  async analyze(rawShortcode: string, type: 'post' | 'reel', rawLimit?: string): Promise<MediaAnalysis> {
    const limit = this.engagementLimit(rawLimit, 200);
    return this.mediaPage(rawShortcode, type, async (page, appId, media) => {
      const comments = await this.collectComments(page, appId, media.shortcode, limit, true);
      const likes = await this.collectLikes(page, appId, media.shortcode, limit, media.metrics?.likeCount ?? null);
      return { media, comments, likes };
    });
  }

  private engagementLimit(raw: string | undefined, fallback: number): number {
    const limit = raw === undefined ? fallback : Number(raw);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new BadRequestException('limit must be an integer from 1 to 1000');
    return limit;
  }

  async comments(shortcode: string, rawLimit?: string): Promise<CommentsResult> {
    const limit = this.engagementLimit(rawLimit, 200);
    const progress = await this.database.commentProgress(shortcode);
    return this.mediaPage(shortcode, progress.type,
      (page, appId, media) => this.collectComments(page, appId, media.shortcode, limit, true));
  }

  async likes(shortcode: string, rawLimit?: string): Promise<LikesResult> {
    const limit = this.engagementLimit(rawLimit, 200);
    return this.mediaPage(shortcode, 'post', (page, appId, media) => this.collectLikes(page, appId, media.shortcode, limit, media.metrics?.likeCount ?? null));
  }

  private async collectComments(page: InstagramTransport, appId: string | undefined, shortcode: string, limit: number,
    resume = false): Promise<CommentsResult> {
    const geography=await this.database.geography(shortcode);
    if(geography?.status==='excluded'){
      const unavailable:CollectionCoverage={status:'unavailable',collected:0,nextCursor:null,reason:`geographic_filter:${geography.reason}`};
      const filtered:CommentsResult={shortcode,comments:[],coverage:unavailable,repliesCoverage:unavailable,partial:true};
      await this.database.saveComments(shortcode,[],filtered);return filtered;
    }
    const progress = resume ? await this.database.commentProgress(shortcode) : null;
    const comments = new Map<string, Comment>((progress?.comments ?? []).map(comment => [comment.id, comment]));
    const targetCount = comments.size + limit;
    const coverage: CollectionCoverage = progress?.coverage?.status === 'complete'
      ? { ...progress.coverage } : { status: 'partial', collected: 0,
        nextCursor: progress?.coverage?.nextCursor ?? null, reason: 'limit_reached' };
    const threads = structuredClone(progress?.repliesCoverage?.threads ?? {});
    const repliesCoverage: CollectionCoverage = { status: 'partial', collected: 0, nextCursor: null,
      threads, reason: 'not_fully_enumerated' };
    const result = (): CommentsResult => ({ shortcode, comments: [...comments.values()], coverage: { ...coverage, collected: comments.size }, repliesCoverage: structuredClone(repliesCoverage), partial: coverage.status !== 'complete' || repliesCoverage.status !== 'complete' });
    const mediaId = shortcodeToMediaId(shortcode);
    let cursor: string | null = progress?.coverage?.nextCursor ?? null;
    let cursorName: 'min_id' | 'max_id' = progress?.coverage?.cursorName ?? 'min_id';
    const visited = new Set<string>();
    let remainingPages = 8;
    for (; coverage.status !== 'complete' && remainingPages > 0 && comments.size < targetCount;) {
      remainingPages--;
      const query = new URLSearchParams({ can_support_threading: 'true', sort_order: 'popular' });
      if (cursor) query.set(cursorName, cursor);
      try {
        const payload = await instagramJson(page, `/api/v1/media/${mediaId}/comments/?${query}`, appId);
        if (!Array.isArray(payload.comments)) throw new ContentUnavailable('comments_not_exposed');
        const parsed = parseComments(payload.comments, shortcode);
        for (const comment of parsed) {
          const previous = comments.get(comment.id);
          if (previous && comment.replyCount != null && previous.replyCount !== comment.replyCount)
            threads[comment.id] = { complete: false, nextCursor: null, cursorName: 'max_id' };
          comments.set(comment.id, comment);
        }
        // Only an explicit exhausted connection can replace a reply request.
        // Matching counters alone do not prove that pagination has ended.
        for (const raw of payload.comments) {
          const connection = raw?.edge_threaded_comments;
          const parent = parsed.find(comment => !comment.parentId && comment.id === String(raw?.pk ?? raw?.id));
          if (!parent || connection?.page_info?.has_next_page !== false || !Array.isArray(connection.edges)) continue;
          const loaded = parsed.filter(comment => comment.parentId === parent.id).length;
          if (Number.isSafeInteger(connection.count) && connection.count >= 0 && loaded === connection.count)
            threads[parent.id] = { complete: true, nextCursor: null, cursorName: 'max_id' };
        }
        const next = payload.next_min_id ?? payload.next_max_id;
        cursorName = payload.next_min_id != null ? 'min_id' : 'max_id';
        cursor = typeof next === 'string' && next ? next : null;
        coverage.nextCursor = cursor;
        coverage.cursorName = cursorName;
        const hasMore = payload.has_more_comments === true || payload.has_more_headload_comments === true;
        const ended = !hasMore && ((payload.has_more_comments === false && payload.has_more_headload_comments === false) ||
          !cursor && (payload.has_more_comments === false || payload.has_more_headload_comments === false));
        if (ended) {
          coverage.status = 'complete'; coverage.reason = null; coverage.nextCursor = null;
        } else if (!cursor) coverage.reason = 'pagination_not_exposed';
        else if (visited.has(cursor)) coverage.reason = 'pagination_stalled';
        await this.database.saveComments(shortcode, parsed, result());
        if (coverage.status === 'complete' || !cursor || visited.has(cursor)) break;
        visited.add(cursor);
      } catch (error) {
        if (!(error instanceof ContentUnavailable)) throw error;
        coverage.status = comments.size ? 'partial' : 'unavailable'; coverage.reason = error.reason; break;
      }
    }
    let allReplies = coverage.status === 'complete';
    for (const parent of coverage.status === 'complete' ? [...comments.values()].filter(c => !c.parentId) : []) {
      const loaded = [...comments.values()].filter(c => c.parentId === parent.id).length;
      const thread = threads[parent.id] ??= { complete: parent.replyCount === 0 && loaded === 0,
        nextCursor: null, cursorName: 'max_id' };
      if (thread.complete) continue;
      let next: string | null = thread.nextCursor;
      let cursorName: 'min_id' | 'max_id' = thread.cursorName;
      const seen = new Set<string>();
      if (next) seen.add(next);
      for (; remainingPages > 0 && comments.size < targetCount;) {
        remainingPages--;
        try {
          const query = new URLSearchParams({ is_chronological: 'true', paging_direction: 'view_more' });
          if (next) query.set(cursorName, next);
          const payload = await instagramJson(page,
            `/api/v1/media/${mediaId}/comments/${parent.id}/child_comments/?${query}`, appId);
          const items = payload.child_comments ?? payload.comments;
          if (!Array.isArray(items)) throw new ContentUnavailable('replies_not_exposed');
          const parsed = items.map(item => parseComment(item,parent.id,shortcode)).filter((c): c is Comment => !!c);
          for (const c of parsed) comments.set(c.id,c);
          cursorName = typeof payload.next_min_id === 'string' ? 'min_id' : 'max_id';
          const cursor = payload.next_min_id ?? payload.next_max_id;
          next = typeof cursor === 'string' && cursor ? cursor : null;
          const hasMore = payload.has_more_tail_child_comments === true || payload.has_more_head_child_comments === true;
          const ended = !hasMore && ((payload.has_more_tail_child_comments === false &&
            payload.has_more_head_child_comments === false) ||
            !next && (payload.has_more_tail_child_comments === false || payload.has_more_head_child_comments === false));
          thread.complete = ended;
          thread.nextCursor = ended ? null : next;
          thread.cursorName = cursorName;
          if (!ended && !next) repliesCoverage.reason = 'reply_pagination_not_exposed';
          else if (!ended && seen.has(next!)) repliesCoverage.reason = 'reply_pagination_stalled';
          await this.database.saveComments(shortcode,parsed,result());
          if (ended || !next || seen.has(next)) break;
          seen.add(next);
        } catch (error) { if (!(error instanceof ContentUnavailable)) throw error; repliesCoverage.reason=error.reason; break; }
      }
      if (!thread.complete) allReplies = false;
    }
    repliesCoverage.collected = [...comments.values()].filter(c => c.parentId).length;
    if (!allReplies && remainingPages === 0) repliesCoverage.reason = 'turn_budget_exhausted';
    if (allReplies) { repliesCoverage.status = 'complete'; repliesCoverage.reason = null; }
    const final = { ...result(), finalSnapshot: !resume };
    await this.database.saveComments(shortcode,final.comments,final);
    return final;
  }

  private async collectLikes(page: InstagramTransport, appId: string | undefined, shortcode: string, limit: number, total: number | null): Promise<LikesResult> {
    const geography=await this.database.geography(shortcode);
    if(geography?.status==='excluded'){
      const filtered:LikesResult={shortcode,users:[],coverage:{status:'unavailable',collected:0,nextCursor:null,reason:`geographic_filter:${geography.reason}`},partial:true};
      await this.database.saveLikes(filtered);return filtered;
    }
    const users = new Map<string, Account>();
    const coverage: CollectionCoverage = { status: 'partial', collected: 0, nextCursor: null, reason: 'limit_reached' };
    const result = (): LikesResult => ({ shortcode, users: [...users.values()], coverage: { ...coverage, collected: users.size }, partial: coverage.status !== 'complete' });
    const visited = new Set<string>(); let cursor: string | null = null;
    for (let pageNumber = 0; pageNumber < 50 && users.size < limit; pageNumber++) {
      try {
        const suffix: string = cursor ? `?max_id=${encodeURIComponent(cursor)}` : '';
        const payload = await instagramJson(page, `/api/v1/media/${shortcodeToMediaId(shortcode)}/likers/${suffix}`, appId);
        if (!Array.isArray(payload.users)) throw new ContentUnavailable('likers_not_exposed');
        for (const user of payload.users) { const parsed = parseAccount(user); if (parsed) users.set(parsed.instagramId || parsed.username,parsed); }
        cursor = typeof payload.next_max_id === 'string' && payload.next_max_id ? payload.next_max_id : null;
        coverage.nextCursor = cursor;
        if ((total !== null && users.size >= total) || (payload.has_more === false && total === null)) { coverage.status='complete'; coverage.reason=null; }
        else if (!cursor) coverage.reason='instagram_list_may_be_limited';
        await this.database.saveLikes(result());
        if (coverage.status === 'complete' || !cursor || visited.has(cursor)) break;
        visited.add(cursor);
      } catch (error) {
        if (!(error instanceof ContentUnavailable)) throw error;
        coverage.status = users.size ? 'partial' : 'unavailable'; coverage.reason = error.reason; break;
      }
    }
    const final = result(); await this.database.saveLikes(final); return final;
  }

  sessionStatus(account?: string) { return this.readSessionStatus(account); }

  private async loginStatuses() {
    const logins = this.logins.length ? this.logins : this.coordination
      ? [{ session: this.session, coordination: this.coordination }] : [];
    return Promise.all(logins.map(async (login, index) => {
      const local = await login.session.readStatus();
      const shared = await login.coordination.gate.status();
      const authenticationBlocked = local.state === 'blocked' && local.lastError !== 'instagram_rate_limited';
      const useShared = local.state !== 'authenticating' && !authenticationBlocked &&
        (shared.state !== 'ready' || local.lastError === 'instagram_rate_limited');
      const status = { ...local, id: `login-${index + 1}`, ...(useShared ? {
        state: shared.state === 'ready' ? 'uninitialized' : shared.state,
        nextRetryAt: shared.nextRetryAt, lastError: shared.lastError } : {}), sharedLogin: shared };
      const fields = { event: 'instagram_login_status', login: status.id, state: status.state,
        reason: status.lastError, nextRetryAt: status.nextRetryAt, intervalMs: shared.requestIntervalMs };
      const signature = JSON.stringify(fields);
      if (this.loggedLoginStates.get(index) !== signature) {
        this.loggedLoginStates.set(index, signature);
        structuredLogger().info(fields, 'instagram_login_status');
      }
      return status;
    }));
  }

  async readSessionStatus(account?: string) {
    if (account) validateUsername(account);
    const logins = await this.loginStatuses();
    if (!logins.length) return this.session.readStatus();
    const available = logins.find(status => loginAvailable(status, 'metrics'));
    const earliest = [...logins].sort((a, b) =>
      (Date.parse(a.nextRetryAt || '') || Infinity) - (Date.parse(b.nextRetryAt || '') || Infinity))[0];
    return { ...(available ?? earliest), configuredLogins: logins.length, logins };
  }

  async reloadSession(index = 1) {
    if (!Number.isSafeInteger(index) || index < 1 || index > Math.max(1, this.logins.length))
      throw new BadRequestException('Invalid login index');
    const session = this.logins[index - 1]?.session ?? this.session;
    await session.reload();
    await session.maintain();
    return this.readSessionStatus();
  }

  async beginManualLogin(index = 1) {
    if (!Number.isSafeInteger(index) || index < 1 || index > Math.max(1, this.logins.length))
      throw new BadRequestException('Invalid login index');
    return (this.logins[index - 1]?.session ?? this.session).beginManualLogin();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    for (const login of this.logins) login.coordination.gate.close();
    await Promise.all(this.logins.map(login => login.session.close()));
    if (!this.logins.length) await this.session.close();
    for (const login of this.logins) login.coordination.close();
  }
}
