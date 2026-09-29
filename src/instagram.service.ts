import {
  BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException,
} from '@nestjs/common';
import type { Page } from 'playwright';
import { validateShortcode, validateUsername } from './config';
import { InstagramSession } from './instagram-session';
import { AuthFailure, SessionExpired } from './auth-errors';
import { extractHomeFeedLinks, extractTimelineLinks, shortcodeToMediaId } from './media-parser';
import type { Account, CollectionCoverage, Comment, CommentsResult, LikesResult, Media, MediaAnalysis, Profile } from './instagram.types';
import { extractMedia, object, parseAccount, parseComment, parseComments } from './engagement-parser';
import { ContentUnavailable, embeddedMediaData, instagramJson } from './instagram-content';
import { DatabaseService } from './database.service';
import { dismissOptionalPrompts } from './browser-auth';
import { pace } from './collection-pacing';

@Injectable()
export class InstagramService implements OnModuleInit, OnModuleDestroy {
  private readonly session = new InstagramSession();
  private readonly logger = new Logger(InstagramService.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly database: DatabaseService) {}

  onModuleInit(): void {
    const maintain = () => void this.session.maintain().catch(() => {
      this.logger.warn(`Instagram authentication: ${this.session.status().lastError || 'unavailable'}`);
    });
    this.timer = setInterval(maintain, 30_000);
    this.timer.unref();
    maintain();
  }

  private withPage<T>(url: string, extract: (page: Page) => Promise<T>, observe?: (page: Page) => void): Promise<T> {
    return this.session.run(url, extract, observe);
  }

  private parseLimit(raw: string | undefined, fallback: number): number {
    const limit = raw === undefined ? fallback : Number(raw);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
      throw new BadRequestException('limit must be an integer from 1 to 200');
    }
    return limit;
  }

  private async scrollForMore(page: Page, count: () => number, limit: number, pending: Array<Promise<void>>, scan?: () => Promise<void>): Promise<void> {
    let previous = count();
    let unchanged = 0;
    for (let step = 0; step < 25 && count() < limit; step++) {
      await pace(page);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(1800);
      await scan?.();
      await Promise.all(pending);
      const current = count();
      unchanged = current === previous ? unchanged + 1 : 0;
      previous = current;
      if (unchanged >= 3) break;
    }
  }

  async profile(rawUsername: string, rawLimit?: string): Promise<Profile> {
    const username = validateUsername(rawUsername);
    const limit = this.parseLimit(rawLimit, 50);
    const url = `https://www.instagram.com/${username}/`;
    const networkLinks: Profile['links'] = [];
    const responseTasks: Array<Promise<void>> = [];
    let captureError: unknown;
    let markTimeline!: () => void;
    const timelineReady = new Promise<void>((done) => { markTimeline = done; });
    const result = await this.withPage(url, async (page) => {
      await Promise.race([timelineReady, page.waitForTimeout(8000)]);
      await Promise.all(responseTasks);
      await this.scrollForMore(page, () => new Set(networkLinks.map(item=>item.shortcode)).size, limit, responseTasks);
      if (captureError) throw captureError;
      const data = await page.evaluate(() => {
        const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[property="${name}"]`)?.content || null;
        const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'))
          .map((a) => a.getAttribute('href') || '')
          .filter((href) => /^\/(p|reel)\/[A-Za-z0-9_-]+\/?(?:\?.*)?$/.test(href))
          .map((href) => {
            const match = href.match(/^\/(p|reel)\/([A-Za-z0-9_-]+)/)!;
            return { type: match[1] === 'reel' ? 'reel' as const : 'post' as const, shortcode: match[2], url: `https://www.instagram.com/${match[1]}/${match[2]}/` };
          });
        return { title: document.title || null, description: meta('og:description'), imageUrl: meta('og:image'), links };
      });
      // Suggested posts also appear in DOM anchors. Prefer the requested profile's timeline.
      const links = networkLinks.length ? networkLinks : data.links;
      await this.database.captureLinks(links, `profile:${username}`);
      return { username, url, ...data, links: Array.from(new Map(links.map((item) => [item.shortcode, item])).values()).slice(0, limit), fetchedAt: new Date().toISOString() };
    }, (page) => {
      page.on('response', (response) => {
        const path = new URL(response.url()).pathname;
        if (!/^(\/api\/graphql|\/graphql\/query)$/.test(path)) return;
        responseTasks.push(response.json().catch(() => null).then(async (payload: unknown) => {
          const links = extractTimelineLinks(payload);
          if (links.length > 0) {
            networkLinks.push(...links);
            await this.database.captureLinks(links, `profile:${username}`);
            markTimeline();
          }
        }).catch((error) => { captureError = error; }));
      });
    });
    result.links=await this.database.visibleLinks(result.links);
    await this.database.saveProfile(result);
    return result;
  }

  async feed(rawLimit?: string): Promise<{ links: Profile['links']; fetchedAt: string; partial: true }> {
    const limit = this.parseLimit(rawLimit, 50);
    const networkLinks: Profile['links'] = [];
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
        networkLinks.push(...links);
        await this.database.captureLinks(links, 'feed');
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
          networkLinks.push(...links);
          await this.database.captureLinks(links, 'feed');
        }).catch((error) => { captureError = error; }));
      });
    });
    result.links=await this.database.visibleLinks(result.links);
    await this.database.saveFeed(result.links);
    return result;
  }

  private async mediaPage<T>(rawShortcode: string, type: 'post' | 'reel', collect: (page: Page, appId: string | undefined, media: Media) => Promise<T>): Promise<T> {
    const shortcode = validateShortcode(rawShortcode);
    const url = `https://www.instagram.com/${type === 'post' ? 'p' : 'reel'}/${shortcode}/`;
    let appId: string | undefined;
    let observed: Media | undefined;
    let captureError: unknown;
    const pending: Promise<void>[] = [];
    return this.withPage(url, async page => {
      await page.waitForTimeout(2500);
      await dismissOptionalPrompts(page);
      await Promise.all(pending);
      if (captureError) throw captureError;
      if (!observed) for (const payload of await embeddedMediaData(page)) {
        observed = extractMedia(payload, shortcode)[0] || observed;
      }
      if (appId) {
        try {
          const payload = await instagramJson(page, `/api/v1/media/${shortcodeToMediaId(shortcode)}/info/`, appId);
          observed = extractMedia(payload, shortcode)[0] || observed;
        } catch (error) { if (!(error instanceof ContentUnavailable)) throw error; }
      }
      const meta = await page.evaluate(() => ({
        title: document.title || null,
        description: document.querySelector<HTMLMetaElement>('meta[property="og:description"]')?.content || null,
        imageUrl: document.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content || null,
        videoUrl: document.querySelector<HTMLMetaElement>('meta[property="og:video"]')?.content || null,
        publishedAt: document.querySelector<HTMLTimeElement>('time[datetime]')?.dateTime || null,
      }));
      const media: Media = { ...meta, shortcode, type, url, detailsAvailable: false, ...observed,
        title: observed?.title || meta.title, fetchedAt: new Date().toISOString() };
      await this.database.saveMedia(media);
      return collect(page, appId, media);
    }, page => {
      page.on('request', request => {
        const u = new URL(request.url());
        if (u.hostname === 'www.instagram.com' && (u.pathname.includes('graphql') || u.pathname.startsWith('/api/v1/'))) appId ||= request.headers()['x-ig-app-id'];
      });
      page.on('response', response => {
        const u = new URL(response.url());
        if (u.hostname !== 'www.instagram.com' || (!u.pathname.includes('graphql') && !u.pathname.startsWith('/api/v1/media/'))) return;
        pending.push(response.json().catch(() => null).then(async payload => {
          for (const item of extractMedia(payload, shortcode)) { observed = item; await this.database.saveMedia(item); }
        }).catch(error => { captureError = error; }));
      });
    });
  }

  async searchTerm(id: string, rawLimit?: string) {
    if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))throw new BadRequestException('Invalid term ID');
    const row=(await this.database.query('SELECT term,enabled,search_type FROM monitored_terms WHERE id=$1',[id])).rows[0];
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
          for(const item of found)links.set(item.shortcode,item);
          await this.database.captureLinks(found,`term:${id}`);
        };
        await scan();await this.scrollForMore(page,()=>links.size,limit,pending,scan);await Promise.all(pending);if(captureError)throw captureError;
        return {status:links.size?'partial':'unavailable',links:[...links.values()].slice(0,limit),partial:true,
          reason:links.size?'instagram_ranked_results':'no_results_or_search_not_exposed'};
      },page=>page.on('response',response=>{
        const u=new URL(response.url());if(u.hostname!=='www.instagram.com'||(!u.pathname.includes('graphql')&&!u.pathname.startsWith('/api/v1/')))return;
        const operation=new URLSearchParams(response.request().postData()||'').get('fb_api_req_friendly_name')||'';
        if(!u.pathname.includes('/fbsearch/')&&!u.pathname.includes('/tags/')&&!/search|keyword|hashtag/i.test(operation))return;
        pending.push(response.json().catch(()=>null).then(async payload=>{
          const media=extractMedia(payload);for(const item of media){links.set(item.shortcode,item);await this.database.saveMedia(item);}
          await this.database.captureLinks(media,`term:${id}`);
        }).catch(error=>{captureError=error;}));
      }));
    }catch(error){if(!(error instanceof NotFoundException))throw error;result={status:'unavailable',links:[],partial:true,reason:'keyword_search_not_exposed'};}
    await this.database.query('UPDATE monitored_terms SET last_scanned_at=now(),last_search_status=$2,last_search_error=$3 WHERE id=$1',[id,result.status,result.reason]);
    result.links=await this.database.visibleLinks(result.links);
    return result;
  }

  async media(rawShortcode: string, type: 'post' | 'reel'): Promise<Media> {
    return this.mediaPage(rawShortcode, type, async (_page, _appId, media) => media);
  }

  async analyze(rawShortcode: string, type: 'post' | 'reel', rawLimit?: string): Promise<MediaAnalysis> {
    const limit = this.engagementLimit(rawLimit, 200);
    return this.mediaPage(rawShortcode, type, async (page, appId, media) => {
      const comments = await this.collectComments(page, appId, media.shortcode, limit);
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
    return this.mediaPage(shortcode, 'post', (page, appId, media) => this.collectComments(page, appId, media.shortcode, limit));
  }

  async likes(shortcode: string, rawLimit?: string): Promise<LikesResult> {
    const limit = this.engagementLimit(rawLimit, 200);
    return this.mediaPage(shortcode, 'post', (page, appId, media) => this.collectLikes(page, appId, media.shortcode, limit, media.metrics?.likeCount ?? null));
  }

  private async collectComments(page: Page, appId: string | undefined, shortcode: string, limit: number): Promise<CommentsResult> {
    const geography=await this.database.geography(shortcode);
    if(geography?.status==='excluded'){
      const unavailable:CollectionCoverage={status:'unavailable',collected:0,nextCursor:null,reason:`geographic_filter:${geography.reason}`};
      const filtered:CommentsResult={shortcode,comments:[],coverage:unavailable,repliesCoverage:unavailable,partial:true};
      await this.database.saveComments(shortcode,[],filtered);return filtered;
    }
    const comments = new Map<string, Comment>();
    const coverage: CollectionCoverage = { status: 'partial', collected: 0, nextCursor: null, reason: 'limit_reached' };
    const repliesCoverage: CollectionCoverage = { status: 'partial', collected: 0, nextCursor: null, reason: 'not_fully_enumerated' };
    const result = (): CommentsResult => ({ shortcode, comments: [...comments.values()], coverage: { ...coverage, collected: comments.size }, repliesCoverage: { ...repliesCoverage }, partial: coverage.status !== 'complete' || repliesCoverage.status !== 'complete' });
    const mediaId = shortcodeToMediaId(shortcode);
    let cursor: string | null = null; let cursorName = 'min_id';
    const visited = new Set<string>();
    for (let pageNumber = 0; pageNumber < 50 && comments.size < limit; pageNumber++) {
      const query = new URLSearchParams({ can_support_threading: 'true', permalink_enabled: 'false' });
      if (cursor) query.set(cursorName, cursor);
      try {
        const payload = await instagramJson(page, `/api/v1/media/${mediaId}/comments/?${query}`, appId);
        if (!Array.isArray(payload.comments)) throw new ContentUnavailable('comments_not_exposed');
        const parsed = parseComments(payload.comments, shortcode);
        for (const comment of parsed) comments.set(comment.id, comment);
        const next = payload.next_min_id ?? payload.next_max_id;
        cursorName = payload.next_min_id != null ? 'min_id' : 'max_id';
        cursor = typeof next === 'string' && next ? next : null;
        coverage.nextCursor = cursor;
        if (payload.has_more_comments === false && payload.has_more_headload_comments !== true) {
          coverage.status = 'complete'; coverage.reason = null;
        } else if (!cursor) coverage.reason = 'pagination_not_exposed';
        await this.database.saveComments(shortcode, parsed, result());
        if (coverage.status === 'complete' || !cursor || visited.has(cursor)) break;
        visited.add(cursor); await page.waitForTimeout(1000);
      } catch (error) {
        if (!(error instanceof ContentUnavailable)) throw error;
        coverage.status = comments.size ? 'partial' : 'unavailable'; coverage.reason = error.reason; break;
      }
    }
    let allReplies = coverage.status === 'complete';
    for (const parent of [...comments.values()].filter(c => !c.parentId)) {
      let loaded = [...comments.values()].filter(c => c.parentId === parent.id).length;
      if (parent.replyCount === null || parent.replyCount === undefined) { allReplies = false; continue; }
      if (loaded >= parent.replyCount) continue;
      let next: string | null = null; const seen = new Set<string>();
      for (let step = 0; step < 50 && comments.size < limit && loaded < parent.replyCount; step++) {
        try {
          const suffix: string = next ? `?max_id=${encodeURIComponent(next)}` : '';
          const payload = await instagramJson(page, `/api/v1/media/${mediaId}/comments/${parent.id}/child_comments/${suffix}`, appId);
          const items = payload.child_comments ?? payload.comments;
          if (!Array.isArray(items)) throw new ContentUnavailable('replies_not_exposed');
          const parsed = items.map(item => parseComment(item,parent.id,shortcode)).filter((c): c is Comment => !!c);
          for (const c of parsed) comments.set(c.id,c);
          loaded = [...comments.values()].filter(c => c.parentId === parent.id).length;
          next = typeof payload.next_max_id === 'string' ? payload.next_max_id : null;
          await this.database.saveComments(shortcode,parsed,result());
          if (!next || seen.has(next)) break;
          seen.add(next); await page.waitForTimeout(1000);
        } catch (error) { if (!(error instanceof ContentUnavailable)) throw error; repliesCoverage.reason=error.reason; break; }
      }
      if (loaded < parent.replyCount) allReplies = false;
    }
    repliesCoverage.collected = [...comments.values()].filter(c => c.parentId).length;
    if (allReplies) { repliesCoverage.status = 'complete'; repliesCoverage.reason = null; }
    const final = result();
    await this.database.saveComments(shortcode,final.comments,final);
    return final;
  }

  private async collectLikes(page: Page, appId: string | undefined, shortcode: string, limit: number, total: number | null): Promise<LikesResult> {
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
        visited.add(cursor); await page.waitForTimeout(1000);
      } catch (error) {
        if (!(error instanceof ContentUnavailable)) throw error;
        coverage.status = users.size ? 'partial' : 'unavailable'; coverage.reason = error.reason; break;
      }
    }
    const final = result(); await this.database.saveLikes(final); return final;
  }

  sessionStatus() {
    return this.session.status();
  }

  async reloadSession() {
    await this.session.reload();
    await this.session.maintain();
    return this.session.status();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.session.close();
  }
}
