import { browserProfileDetails } from './browser-profile-details';
import { initialProfileHttp, initialProfileThroughTor } from './initial-profile-http';
import { runProfileWork, configureProfileWork } from './profile-work';
import { ScrapingEventsService } from './scraping-events.service';
import { preferredLogin, type LoginRole } from './login-roles';
import {
  BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException,
} from '@nestjs/common';
import type { Page, APIRequestContext } from 'playwright';
import { InstagramGraphql } from './instagram-graphql';
import { AsyncLocalStorage } from 'node:async_hooks';
import { positiveInteger, validateShortcode, validateUsername } from './config';
import { logger as structuredLogger } from './logging';
import { configuredLogins, loginAvailable, LoginRotation } from './instagram-logins';
import { createLoginRequestGate } from './login-request-gate';
import { BrowserProfileCapture, browserProfileUser } from './browser-profile';
import { INSTAGRAM_WEB_APP_ID } from './instagram-http';
import { PublicationBatchQueue, PUBLICATION_BATCH_SIZE, PUBLICATION_REQUEST_CONCURRENCY } from './publication-batch-queue';
import { collectGraphqlComments } from './graphql-comments';
import { InstagramSession } from './instagram-session';
import { AuthFailure, SessionExpired } from './auth-errors';
import { extractHomeFeedLinks, shortcodeToMediaId } from './media-parser';
import type { Account, CollectionCoverage, Comment, CommentsResult, LikesResult, Media, MediaAnalysis, Profile } from './instagram.types';
import { extractMedia, object, parseAccount, parseMedia } from './engagement-parser';
import { ContentUnavailable, embeddedMediaData, instagramJson, type InstagramTransport, type InstagramApi } from './instagram-content';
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
  private readonly taskRole = new AsyncLocalStorage<LoginRole>();
  private readonly logger = new Logger(InstagramService.name);
  private timer?: NodeJS.Timeout;
  private torActivation?: Promise<void>;
  private torProbeAfter = 0;
  private readonly publicationApi = new AsyncLocalStorage<InstagramApi>();
  private readonly publicationBatches = new PublicationBatchQueue(tasks =>
    this.taskRole.run('comments', () => this.withSession('collection', session => session.runApi(async api => {
      const started = Date.now();
      structuredLogger().info({ event: 'publication_graphql_batch_started', publications: tasks.length,
        maxConcurrentRequests: PUBLICATION_REQUEST_CONCURRENCY, batchCapacity: PUBLICATION_BATCH_SIZE }, 'publication_graphql_batch_started');
      let active = 0;
      let peakConcurrentRequests = 0;
      let blocked: unknown;
      const waiting: Array<() => void> = [];
      const request = async <T>(operation: () => Promise<T>): Promise<T> => {
        if (active >= PUBLICATION_REQUEST_CONCURRENCY) await new Promise<void>(resolve => waiting.push(resolve));
        else active++;
        peakConcurrentRequests = Math.max(peakConcurrentRequests, active);
        try {
          if (blocked) throw blocked;
          return await operation();
        } catch (error) {
          if (error instanceof AuthFailure || error instanceof SessionExpired) blocked = error;
          throw error;
        } finally {
          const next = waiting.shift();
          if (next) next(); else active--;
        }
      };
      const shared: InstagramApi = {
        json: path => request(() => api.json(path)),
        ...(api.graphql ? { graphql: (operation: Parameters<NonNullable<InstagramApi['graphql']>>[0], variables: Record<string, unknown>) =>
          request(() => api.graphql!(operation, variables)) } : {}),
      };
      // Restore the task's profile/cancellation context first, then supply this batch's HTTP API.
      // A snapshot taken before the batch started otherwise clears publicationApi and queues
      // a nested runApi behind the same session that is awaiting this task.
      const results = await Promise.allSettled(tasks.map(task => task(run => this.publicationApi.run(shared, run))));
      const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected' &&
        (r.reason instanceof AuthFailure || r.reason instanceof SessionExpired)) ??
        results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      structuredLogger().info({ event: 'publication_graphql_batch_finished', publications: tasks.length,
        completed: results.filter(r => r.status === 'fulfilled').length,
        failed: results.filter(r => r.status === 'rejected').length, peakConcurrentRequests, durationMs: Date.now() - started },
        'publication_graphql_batch_finished');
      if (failure) throw failure.reason;
    }, 'collection', true))));
  private pendingPublications = 0;

  constructor(private readonly database: DatabaseService, private readonly events: ScrapingEventsService) {}

  private coordination?: Awaited<ReturnType<typeof createLoginRequestGate>>;

  async onModuleInit(): Promise<void> {
    configureProfileWork(async username => {
      const registration = await this.database.collection('registered_profiles')
        .findOne({ _id: `instagram:${username}`, enabled: true } as any,
          { projection: { initial_message_id: 1 } });
      if (registration) return { enabled: true, registration: registration.initial_message_id };
      const monitor = await this.database.collection('monitors')
        .findOne({ _id: `profile:${username}`, enabled: true } as any, { projection: { _id: 1 } });
      return { enabled: Boolean(monitor) };
    });
    try {
      for (const [index, options] of this.loginOptions.entries()) {
        const coordination = await createLoginRequestGate(options.sessionFile, options.email);
        const session = index === 0 ? this.session : new InstagramSession({ ...options, account: `login_${index + 1}` });
        session.setRequestGate(coordination.gate);
        if (options.tor) {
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
    const maintain = async () => {
      await this.recoverRoleLogins();
      // Unused accounts authenticate lazily when actual work selects them.
      const index = this.rotation.active;
      const status = (await this.loginStatuses())[index];
      if (!status || !loginAvailable(status, 'metrics')) return;
      await this.logins[index].session.maintain();
    };
    this.timer = setInterval(() => void maintain().catch(() => {
      this.logger.warn('Active Instagram session maintenance failed');
    }), 30_000);
    this.timer.unref();
  }

  private async recoverRoleLogins() {
    if (this.torActivation || Date.now() < this.torProbeAfter) return;
    const statuses = await this.loginStatuses();
    const recover = this.loginOptions.map((options, index) => ({ options, index }))
      .filter(({ options, index }) => options.tor && statuses[index]?.transport === 'tor' &&
        (statuses[index]?.state === 'recovering' && statuses[index]?.lastError === 'instagram_rate_limited' && loginAvailable(statuses[index], 'metrics') ||
          statuses[index]?.reauthenticationRequired && loginAvailable(statuses[index], 'metrics')));
    if (!recover.length) return;
    const target = await this.database.collection('registered_profiles').findOne({ enabled: true },
      { projection: { username: 1 }, sort: { created_at: -1 } });
    if (!target?.username) return;
    this.torProbeAfter = Date.now() + 60_000;
    this.torActivation = (async () => {
      for (const login of recover) {
        try {
          if (statuses[login.index].reauthenticationRequired) {
            await this.loginContext.run(login.index, () => this.profile(String(target.username), undefined, 'metrics'));
          }
          await initialProfileThroughTor(String(target.username), [login],
            async (index, startedAt) => this.confirmTorLoginRecovery(index, startedAt,
              (await this.logins[index].coordination.gate.status()).lastOperation || 'profile_metadata'),
            (http, index, username) => this.verifyTorOperation(http, index, username));
        } catch { structuredLogger().warn({ event: 'role_login_recovery_deferred', login: login.index + 1 },
          'role_login_recovery_deferred'); }
      }
    })();
    try { await this.torActivation; } finally { this.torActivation = undefined; }
  }

  private async activateTorWhenExhausted(statuses: Awaited<ReturnType<InstagramService['loginStatuses']>>) {
    if (statuses.some(status => loginAvailable(status, 'collection')) ||
        statuses.some(status => !['cooldown', 'blocked', 'recovering'].includes(status.state)) ||
        !statuses.some(status => status.lastError === 'instagram_rate_limited')) return;
    if (this.torActivation) return this.torActivation;
    if (Date.now() < this.torProbeAfter) return;
    this.torActivation = (async () => {
      for (const [index, login] of this.logins.entries()) {
        if (statuses[index]?.lastError !== 'instagram_rate_limited') continue;
        if (await login.session.enableTorFallback()) {
          structuredLogger().warn({ component: 'authentication', event: 'tor_fallback_after_accounts_exhausted',
            login: index + 1, configuredLogins: statuses.length, nextRetryAt: statuses[index].nextRetryAt },
            'All direct accounts unavailable; testing authenticated Tor transport');
        }
      }
      const target = await this.database.collection('registered_profiles').findOne({ enabled: true },
        { sort: { created_at: -1 }, projection: { username: 1 } });
      if (!target?.username) return;
      const tor = this.loginOptions.map((options, index) => ({ options, index }))
        .filter(({ options, index }) => options.tor && statuses[index]?.lastError === 'instagram_rate_limited' &&
          statuses[index]?.state !== 'blocked');
      tor.sort((a, b) => Number(b.index === this.rotation.active) - Number(a.index === this.rotation.active));
      try {
        structuredLogger().info({ event: 'tor_recovery_probe_started', username: target.username },
          'tor_recovery_probe_started');
        await initialProfileThroughTor(String(target.username), tor,
          async (index, startedAt) => this.confirmTorLoginRecovery(index, startedAt,
            (await this.logins[index].coordination.gate.status()).lastOperation || 'profile_metadata'),
          (http, index, username) => this.verifyTorOperation(http, index, username));
      } catch {
        this.torProbeAfter = Date.now() + 60_000;
        structuredLogger().warn({ event: 'tor_recovery_probe_failed', retryInSeconds: 60 },
          'tor_recovery_probe_failed');
      }
    })();
    try { await this.torActivation; } finally { this.torActivation = undefined; }
  }

  private async verifyTorOperation(http: APIRequestContext, index: number, username: string) {
    const status = await this.logins[index].coordination.gate.status();
    const operation = status.lastOperation;
    if (!operation || operation === 'profile_metadata') return;
    if (!['profile_posts', 'post_metadata', 'post_comments', 'comment_replies'].includes(operation))
      throw new ContentUnavailable('tor_recovery_operation_not_supported');
    const variables = { ...JSON.parse(status.lastVariables), first: 1, after: null };
    if (operation === 'profile_posts') Object.assign(variables, { username: variables.username || username,
      before: null, last: null, data: { count: 1, include_relationship_info: true, latest_reel_media: true } });
    const graph = new InstagramGraphql(http, () => {}, fields =>
      structuredLogger().info({ ...fields, event: 'tor_operation_probe', login: index + 1 }, 'tor_operation_probe'));
    const result = await graph.query(operation as Parameters<InstagramGraphql['query']>[0], variables);
    const data = result.data;
    const valid = operation === 'profile_posts' ? Array.isArray(data?.xdt_api__v1__feed__user_timeline_graphql_connection?.edges)
      : operation === 'post_comments' ? Array.isArray(data?.shortcode_media?.edge_media_to_parent_comment?.edges)
      : operation === 'comment_replies' ? Array.isArray(data?.comment?.edge_threaded_comments?.edges)
      : Boolean(data?.xdt_api__v1__media__shortcode__web_info?.items?.length ??
        data?.xdt_shortcode_media ?? data?.shortcode_media);
    if (!valid) throw new ContentUnavailable('tor_recovery_data_not_exposed');
  }

  private async confirmTorLoginRecovery(index: number, startedAt: string, operation = 'profile_metadata') {
    const login = this.logins[index];
    if (!login || !await login.coordination.gate.confirmTransportRecovery(startedAt, operation)) return;
    await login.session.confirmTorRecovery();
    this.torProbeAfter = 0;
    structuredLogger().info({ event: 'tor_account_pause_cleared', login: index + 1 }, 'tor_account_pause_cleared');
  }

  private async withSession<T>(priority: 'metrics' | 'collection', operation: (session: InstagramSession) => Promise<T>) {
    const assigned = this.loginContext.getStore();
    if (assigned !== undefined) return operation(this.logins[assigned]?.session ?? this.session);
    if (!this.logins.length) return operation(this.session);
    const statuses = await this.loginStatuses();
    const previous = this.rotation.active;
    const role = this.taskRole.getStore() ?? (priority === 'metrics' ? 'metadata' : 'comments');
    const preferred = preferredLogin(role, statuses.length);
    let index: number;
    try { index = loginAvailable(statuses[preferred], priority) ? preferred : this.rotation.choose(statuses, priority); }
    catch (error) { await this.activateTorWhenExhausted(statuses); throw error; }
    if (index !== previous) structuredLogger().info({ component: 'authentication',
      event: 'instagram_active_login_changed', previousLogin: previous + 1, login: index + 1,
      reason: statuses[previous]?.lastError, nextRetryAt: statuses[previous]?.nextRetryAt },
      'Active account unavailable; switching to next account');
    this.logger.log(`Instagram ${priority} task for ${this.accountContext.getStore() ?? 'default'} assigned to login-${index + 1}`);
    structuredLogger().info({ event: 'instagram_task_login_assigned', role, login: index + 1,
      preferredLogin: preferred + 1, fallback: index !== preferred }, 'instagram_task_login_assigned');
    return this.loginContext.run(index, async () => {
      try { return await operation(this.logins[index].session); }
      catch (error) {
        // The failing operation has released its gate before transport changes.
        try { await this.activateTorWhenExhausted(await this.loginStatuses()); }
        catch { structuredLogger().warn({ component: 'authentication', event: 'tor_fallback_unavailable' },
          'Unable to activate Tor fallback; saved account pauses remain in effect'); }
        throw error;
      }
    });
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
      if (owner === this.rotation.active && statuses[owner] && loginAvailable(statuses[owner], priority))
        return this.loginContext.run(owner, run);
      this.retainedLogins.delete(url);
    }
    return run();
  }

  runForAccount<T>(account: string | undefined, operation: () => Promise<T>,
    priority: 'metrics' | 'collection' = 'collection', role: LoginRole = priority === 'metrics' ? 'metadata' : 'comments'): Promise<T> {
    const run = () => this.taskRole.run(role, () => this.withSession(priority, () => operation()));
    return account ? runProfileWork(validateUsername(account), () => this.accountContext.run(validateUsername(account), run)) : run();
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

  private async requestedProfileUsername(username: string) {
    const registration = await this.database.collection<{ _id: string; instagram_username?: string }>('registered_profiles')
      .findOne({ _id: `instagram:${username}` });
    return typeof registration?.instagram_username === 'string' ? validateUsername(registration.instagram_username) : username;
  }

  async initialProfile(rawUsername: string): Promise<Profile> {
    const username = validateUsername(rawUsername);
    const requestedUsername = await this.requestedProfileUsername(username);
    const statuses = await this.loginStatuses();
    const tor = this.loginOptions.map((options, index) => ({ options, index }))
      .filter(({ options, index }) => options.tor && statuses[index]?.transport === 'tor' &&
        loginAvailable(statuses[index], 'collection'));
    const direct = this.loginOptions.map((options, index) => ({ options, index }))
      .filter(({ index }) => statuses[index]?.transport !== 'tor' && loginAvailable(statuses[index], 'collection'));
    const available = tor.length ? tor : direct;
    if (available.length) {
      const preferred = preferredLogin('metadata', this.logins.length);
      available.sort((a, b) => Number(b.index === preferred) - Number(a.index === preferred));
      const captured = await runProfileWork(username, () => initialProfileHttp(requestedUsername, available,
        tor.length ? (index, startedAt) => this.confirmTorLoginRecovery(index, startedAt) : undefined,
        undefined, tor.length ? 'tor' : 'direct'));
      const snapshot: Profile = { ...captured, username };
      const registered = await this.database.collection('registered_profiles')
        .findOne({ _id: `instagram:${username}`, enabled: true } as any);
      if (!registered) throw new ContentUnavailable('profile_registration_removed');
      await this.database.saveProfile(snapshot);
      await this.database.saveProfileMetric({ username, capturedAt: snapshot.fetchedAt,
        followers: snapshot.counts?.followers ?? null, following: snapshot.counts?.following ?? null,
        posts: snapshot.counts?.posts ?? null });
      await this.database.collection<{ _id: string }>('profile_discovery_progress').updateOne({ _id: username },
        { $set: { userId: snapshot.instagramId } }, { upsert: true });
      return snapshot;
    }
    return this.runForAccount(username, () => this.profile(username));
  }

  async profile(rawUsername: string, rawLimit?: string, priority: 'metrics' | 'collection' = 'collection'): Promise<Profile> {
    const username = validateUsername(rawUsername);
    this.parseLimit(rawLimit, 50, 2000);
    const requestedUsername = await this.requestedProfileUsername(username);
    const progress = this.database.collection<{ _id: string; userId?: string }>('profile_discovery_progress');
    const previous = await progress.findOne({ _id: username });
    const cachedOwner = previous?.userId ? null : await this.database.collection<{ _id: string;
      media?: { owner?: Account } }>('posts').findOne({ 'media.owner.username': username,
        'media.owner.instagramId': { $type: 'string' } }, { projection: { 'media.owner.instagramId': 1 } });
    const read = async (api: InstagramApi) => {
      if (!api.graphql) throw new ContentUnavailable('graphql_transport_unavailable');
      let id = previous?.userId ?? cachedOwner?.media?.owner?.instagramId ?? '';
      if (!/^\d+$/.test(id)) {
        // First-time username lookup only. Do not enumerate or persist posts here.
        const identity = profileUser(await api.json(`/api/v1/users/web_profile_info/?username=${encodeURIComponent(requestedUsername)}`));
        if (String(identity.username).toLowerCase() !== requestedUsername.toLowerCase())
          throw new ContentUnavailable('profile_identity_not_exposed');
        id = String(identity.pk ?? identity.id ?? '');
      }
      if (!/^\d+$/.test(id)) throw new ContentUnavailable('profile_identity_not_exposed');
      const user = browserProfileUser(await api.graphql('profile_metadata', { id, enable_integrity_filters: true }), username, id);
      if (!user) throw new ContentUnavailable('graphql_profile_not_exposed');
      const counts = profileCounts(user, String(user.username));
      const details = profileDetails(user, String(user.username));
      if (!details || counts.followers === null || counts.following === null)
        throw new ContentUnavailable('graphql_profile_counts_not_exposed');
      const snapshot: Profile = { username, url: `https://www.instagram.com/${username}/`,
        title: details.fullName || username, description: details.biography,
        imageUrl: details.imageUrl ?? null, ...details, links: [],
        counts: { ...counts, posts: user.media_count ?? object(user.edge_owner_to_timeline_media).count ?? null },
        instagramId: id, profileMappedAt: new Date().toISOString(), fetchedAt: new Date().toISOString() };
      await this.database.saveProfile(snapshot);
      await progress.updateOne({ _id: username }, { $set: { userId: id } }, { upsert: true });
      structuredLogger().info({ event: 'profile_metadata_mapped', username, browserUsed: false,
        postsEnumerated: false }, 'profile_metadata_mapped');
      return snapshot;
    };
    return this.withSession(priority, session => priority === 'metrics'
      ? session.runMetricsApi(read) : session.runApi(read, 'collection', true, false));
  }

  async profilePosts(rawUsername: string, rawLimit?: string): Promise<Profile> {
    const username = validateUsername(rawUsername);
    this.parseLimit(rawLimit, 50, 2000);
    const requestedUsername = await this.requestedProfileUsername(username);
    const stored = await this.database.collection<Profile & { _id: string; profileMappedAt?: string }>('profiles')
      .findOne({ _id: username });
    if (!stored?.profileMappedAt) throw new ContentUnavailable('profile_metadata_required');
    const known = new Map((await this.database.discoveredLinks(username)).map(link => [link.shortcode, link]));
    const progress = this.database.collection<{ _id: string; complete?: boolean; transport?: string;
      nextCursor?: string | null; userId?: string; seenShortcodes?: string[]; updatedAt?: string;
      incremental?: boolean; knownPages?: number }>('profile_discovery_progress');
    const previous = await progress.findOne({ _id: username });
    let after = previous?.transport === 'graphql' && !previous.complete ? previous.nextCursor ?? null : null;
    const incremental = previous?.transport === 'graphql' && (previous.complete === true || previous.incremental === true);
    let knownPages = previous?.complete ? 0 : previous?.knownPages ?? 0;
    const seen = new Set(previous?.transport === 'graphql' && !previous.complete ? previous.seenShortcodes ?? [] : []);
    return this.withSession('collection', session => session.runApi(async api => {
      if (!api.graphql) throw new ContentUnavailable('graphql_transport_unavailable');
      const pageVariables = () => ({ username: requestedUsername, first: 50, after, before: null, last: null,
        data: { count: 50, include_relationship_info: true, latest_reel_media: true } });
      const id = previous?.userId;
      if (!id) throw new ContentUnavailable('profile_metadata_required');
      const counts = stored.counts ?? { followers: null, following: null, posts: null };
      const details = { fullName: stored.fullName ?? null, biography: stored.biography ?? null,
        imageUrl: stored.imageUrl, externalUrl: stored.externalUrl, category: stored.category,
        isPrivate: stored.isPrivate, isVerified: stored.isVerified };
      const posts = counts.posts;
      let snapshot: Profile;
      // Persist every page before advancing its cursor. The collection workers can
      // consume these IDs immediately, without waiting for the entire profile.
      const pageBudget = Math.min(8, positiveInteger(process.env.PROFILE_DISCOVERY_PAGES_PER_TURN, 2,
        'PROFILE_DISCOVERY_PAGES_PER_TURN'));
      for (let page = 0; page < pageBudget; page++) {
        const started = Date.now();
        const response = await api.graphql('profile_posts', pageVariables());
        const connection = response.data?.xdt_api__v1__feed__user_timeline_graphql_connection;
        if (!connection || !Array.isArray(connection.edges) ||
            typeof connection.page_info?.has_next_page !== 'boolean')
          throw new ContentUnavailable('graphql_profile_connection_not_exposed');
        const pageInfo = connection.page_info;
        const nextCursor = pageInfo.end_cursor ?? null;
        if (pageInfo.has_next_page && (!nextCursor || nextCursor === after))
          throw new ContentUnavailable('graphql_profile_cursor_not_advancing');
        const media = connection.edges.map((edge: any) => parseMedia(edge.node?.media ?? edge.node));
        if (media.some((item: Media | null) => !item))
          throw new ContentUnavailable('graphql_profile_media_not_exposed');
        const links: Profile['links'] = media.map((item: Media) => ({ shortcode: item.shortcode,
          type: item.type, url: item.url, preview: { imageUrl: item.imageUrl, caption: item.caption ?? null,
            publishedAt: item.publishedAt, metrics: item.metrics ?? null } }));
        knownPages = incremental && links.length > 0 && links.every(link => known.has(link.shortcode)) ? knownPages + 1 : 0;
        await this.database.captureLinks(links, `profile:${username}`);
        const persisted = await this.database.collection<{ _id: string; media?: Media }>('posts')
          .find({ _id: { $in: links.map(link => link.shortcode) } }, { projection: { media: 1 } }).toArray();
        const mapped = new Set(persisted.filter(post => post.media).map(post => post._id));
        for (const item of media as Media[]) if (!mapped.has(item.shortcode))
          await this.database.saveMedia(item);
        for (const link of links) { known.set(link.shortcode, { ...known.get(link.shortcode), ...link }); seen.add(link.shortcode); }
        const complete = pageInfo.has_next_page === false || incremental && knownPages >= 2;
        snapshot = { username, url: `https://www.instagram.com/${username}/`, title: details.fullName || username,
          description: details.biography, ...details, instagramId: id, profileMappedAt: stored.profileMappedAt,
          counts: { ...counts, posts }, links: [...known.values()].sort((a, b) =>
            (b.preview?.publishedAt ?? '').localeCompare(a.preview?.publishedAt ?? '')),
          discoveredCount: known.size, discoveryComplete: complete,
          discoveryBatch: { pendingShortcodes: links.map(link => link.shortcode), observedAt: new Date().toISOString() },
          fetchedAt: new Date().toISOString() };
        await this.database.saveProfile(snapshot);
        await progress.updateOne({ _id: username }, { $set: { complete, transport: 'graphql',
          nextCursor: complete ? null : nextCursor, userId: id, seenShortcodes: [...seen], incremental,
          knownPages, updatedAt: new Date().toISOString() },
          $unset: { scrollY: '', processedShortcodes: '', pendingShortcodes: '' } }, { upsert: true });
        await this.events.emit({ type: 'posts.discovered', username, shortcodes: links.map(link => link.shortcode) });
        structuredLogger().info({ event: 'profile_discovery_graphql_page', username, page,
          returned: links.length, discovered: known.size, seenThisScan: seen.size, expected: posts,
          hasNextPage: pageInfo.has_next_page, durationMs: Date.now() - started,
          browserUsed: false }, 'profile_discovery_graphql_page');
        if (complete) return snapshot;
        after = nextCursor;
      }
      return snapshot!;
    }, 'collection', true, false));
  }

  async metrics(rawUsername: string) {
    const username = validateUsername(rawUsername);
    const profile = await this.profile(username, undefined, 'metrics');
    const metric = { username, capturedAt: new Date().toISOString(),
      followers: profile.counts?.followers ?? null, following: profile.counts?.following ?? null,
      posts: profile.counts?.posts ?? null };
    await this.database.saveProfileMetric(metric);
    return metric;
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

  async refreshImages(rawShortcode: string): Promise<{ shortcode: string; refreshed: boolean }> {
    const shortcode = validateShortcode(rawShortcode);
    const before = await this.database.collection('posts').findOne({ _id: shortcode } as any);
    const previous = before?.publishedSnapshot?.media ?? before?.media;
    const type = before?.type === 'reel' ? 'reel' : 'post';
    return this.mediaPage(shortcode, type, async (api, _appId, media) => {
      await this.database.collection('posts').updateOne({ _id: shortcode } as any, { $set: {
        'preview.imageUrl': media.imageUrl,
        ...(before?.publishedSnapshot ? { 'publishedSnapshot.media.imageUrl': media.imageUrl,
          'publishedSnapshot.media.assets': media.assets, 'publishedSnapshot.media.videoUrl': media.videoUrl } : {}),
      } });
      const progress = await this.database.commentProgress(shortcode);
      await collectGraphqlComments(api, media, { ...progress, coverage: undefined, repliesCoverage: undefined },
        result => this.database.saveComments(shortcode, result.comments, result));
      structuredLogger().info({ event: 'publication_images_refreshed', shortcode }, 'publication_images_refreshed');
      return { shortcode, refreshed: true };
    }, undefined, 1);
  }

  private async mediaPage<Result>(rawShortcode: string, type: 'post' | 'reel',
    collect: (api: InstagramApi, appId: string | undefined, media: Media) => Promise<Result>, cachedMedia?: Media, priority = 0): Promise<Result> {
    const shortcode = validateShortcode(rawShortcode);
    this.pendingPublications++;
    const turn = this.publicationBatches.run(async () => {
      const started = Date.now();
      structuredLogger().info({ event: 'publication_graphql_started', shortcode, type, batchSize: PUBLICATION_BATCH_SIZE,
        batchIntervalMs: 10000 }, 'publication_graphql_started');
      try {
        const execute = async (api: InstagramApi) => {
          const acquiredAt = Date.now();
          structuredLogger().info({ event: 'publication_graphql_session_acquired', shortcode,
            queueWaitMs: acquiredAt - started }, 'publication_graphql_session_acquired');
          if (!api.graphql) throw new ContentUnavailable('graphql_transport_unavailable');
          if (cachedMedia) {
            structuredLogger().info({ event: 'publication_graphql_metadata_reused', shortcode,
              source: 'stored_mapping', metadataRequests: 0 }, 'publication_graphql_metadata_reused');
            return collect(api, INSTAGRAM_WEB_APP_ID, cachedMedia);
          }
          const payload = await api.graphql('post_metadata', { shortcode });
          const item = payload.data?.xdt_api__v1__media__shortcode__web_info?.items?.[0];
          const parsed = parseMedia(item);
          if (!parsed || parsed.shortcode !== shortcode) throw new ContentUnavailable('graphql_media_not_exposed');
          const media: Media = { ...parsed, type: parsed.type === 'reel' ? 'reel' : type };
          await this.database.saveMedia(media);
          structuredLogger().info({ event: 'publication_graphql_metadata', shortcode,
            durationMs: Date.now() - acquiredAt, metrics: media.metrics }, 'publication_graphql_metadata');
          return collect(api, INSTAGRAM_WEB_APP_ID, media);
        };
        const api = this.publicationApi.getStore();
        return api ? await execute(api) : await this.withSession('collection', session => session.runApi(execute, 'collection', true));
      } finally {
        structuredLogger().info({ event: 'publication_graphql_finished', shortcode,
          durationMs: Date.now() - started },
          'publication_graphql_finished');
      }
    }, priority);
    return turn.finally(() => { this.pendingPublications--; });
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
      const comments = await this.collectComments(page, media);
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
    this.engagementLimit(rawLimit, 200);
    const progress = await this.database.commentProgress(shortcode);
    const stored = await this.database.collection('posts').findOne({ _id: validateShortcode(shortcode) } as any, { projection: { media: 1 } });
    return this.mediaPage(shortcode, progress.type,
      (page, appId, media) => this.collectComments(page, media), stored?.media as Media | undefined);
  }

  async likes(shortcode: string, rawLimit?: string): Promise<LikesResult> {
    const limit = this.engagementLimit(rawLimit, 200);
    return this.mediaPage(shortcode, 'post', (page, appId, media) => this.collectLikes(page, appId, media.shortcode, limit, media.metrics?.likeCount ?? null));
  }

  private async collectComments(transport: InstagramTransport, media: Media): Promise<CommentsResult> {
    const shortcode = media.shortcode;
    const geography = await this.database.geography(shortcode);
    if (geography?.status === 'excluded') {
      const unavailable: CollectionCoverage = { status: 'unavailable', collected: 0, nextCursor: null,
        reason: `geographic_filter:${geography.reason}` };
      const filtered: CommentsResult = { shortcode, comments: [], coverage: unavailable,
        repliesCoverage: unavailable, partial: true };
      await this.database.saveComments(shortcode, [], filtered);
      return filtered;
    }
    if (!('json' in transport) || !transport.graphql) throw new ContentUnavailable('graphql_transport_unavailable');
    const progress = await this.database.commentProgress(shortcode);
    const result = await collectGraphqlComments(transport, media, progress,
      capture => this.database.saveComments(shortcode, capture.comments, capture));
    structuredLogger().info({ event: 'publication_graphql_comments', shortcode,
      collected: result.comments.length, expected: media.metrics?.commentCount,
      reported: result.coverage.reportedCount, commentsStatus: result.coverage.status,
      repliesStatus: result.repliesCoverage.status, reason: result.coverage.reason }, 'publication_graphql_comments');
    return result;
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
        (!local.lastError || local.lastError === 'instagram_rate_limited') &&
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
    let logins = await this.loginStatuses();
    if (logins.length && !logins.some(status => loginAvailable(status, 'collection'))) {
      // Status reads drive every queue lane. A network recovery probe must not
      // hold up scheduling metrics or unrelated profiles while it waits on Tor.
      void this.activateTorWhenExhausted(logins).catch(() => {
        this.logger.warn('Instagram recovery probe deferred');
      });
    }
    if (!logins.length) return this.session.readStatus();
    const active = logins[this.rotation.active];
    const available = active && loginAvailable(active, 'metrics') ? active
      : logins.find(status => loginAvailable(status, 'metrics'));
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
