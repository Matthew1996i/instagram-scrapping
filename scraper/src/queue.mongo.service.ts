import { BadRequestException, HttpException, Injectable, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import type { Document, Filter } from 'mongodb';
import { MongoDatabaseService } from './database.mongo.service';
import { InstagramService } from './instagram.service';
import { positiveInteger, validateShortcode, validateUsername } from './config';
import { logger, requestContext } from './logging';
import { JevService } from './jev.service';
import { PUBLICATION_BATCH_SIZE } from './publication-batch-queue';
import { nextProfilePublication } from './profile-collection-plan';
import { publicationReady } from './publication-readiness';
import { dedicatedMetricFilter, metricCollectionDue } from './profile-metrics';
import { mappingRetry } from './mapping-retry';
import type { Profile } from './instagram.types';
import { ScrapingEventsService } from './scraping-events.service';
import { handleScrapingEvent } from './scraping-event-handler';
import { releaseWork, renewWork, reserveWork } from './work-reservation';
import { recoverMetricJobs } from './metric-job-recovery';
import { loginAvailable } from './instagram-logins';

export type JobKind = 'profile' | 'profile_posts' | 'feed' | 'post' | 'reel' | 'comments' | 'likes' | 'term' | 'social' | 'analysis' | 'metrics' | 'media';
type Job = Document & { _id: string; id: string; kind: JobKind; target: string; item_limit: number;
  dedupe_key: string; state: 'queued' | 'running' | 'completed' | 'failed'; attempts: number;
  max_attempts: number; available_at: string; lease_until: string | null; owner: string | null;
  priority: number; result?: unknown; last_error: string | null; request_id?: string; retry_failures?: number;
  analysis_origin?: 'initial' | 'manual';
  account?: string;
  created_at: string; updated_at: string };
const iso = () => new Date().toISOString();
const later = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

export function jobParameters(kind: JobKind, target: string, rawLimit?: string) {
  if (!['profile', 'profile_posts', 'feed', 'post', 'reel', 'comments', 'likes', 'term', 'social', 'analysis', 'metrics', 'media'].includes(kind)) throw new BadRequestException('Invalid job kind');
  if (kind === 'profile' || kind === 'profile_posts' || kind === 'social' || kind === 'analysis' || kind === 'metrics') target = validateUsername(target);
  else if (kind === 'term') { if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(target)) throw new BadRequestException('Invalid term ID'); }
  else if (kind !== 'feed') target = validateShortcode(target);
  else target = '';
  const engagement = ['post', 'reel', 'comments', 'likes'].includes(kind);
  const limit = rawLimit === undefined ? (engagement ? 200 : 50) : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > (['profile', 'profile_posts'].includes(kind) ? 2000 : engagement ? 1000 : 200))
    throw new BadRequestException('Invalid limit');
  return { kind, target, limit, key: ['profile', 'profile_posts'].includes(kind) ? `${kind}:${target}` : `${kind}:${target}:${limit}` };
}

@Injectable()
export class MongoQueueService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = logger().child({ component: 'queue' });
  private readonly owner = randomUUID();
  private readonly maxAttempts = positiveInteger(process.env.QUEUE_MAX_ATTEMPTS, 5, 'QUEUE_MAX_ATTEMPTS');
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private wakePending = false;
  private stopping = false;
  private mediaScanAfter = 0;
  private planning?: ReturnType<MongoQueueService['buildRegisteredPlan']>;
  private queue?: Queue;
  private analysisQueue?: Queue;
  private metricsQueue?: Queue;
  private worker?: Worker;
  private analysisWorker?: Worker;
  private metricsWorker?: Worker;
  private readonly accountLanes = new Map<string, { queue: Queue; worker: Worker }>();
  private readonly redisConnection = { host: process.env.REDIS_HOST || '127.0.0.1',
    port: positiveInteger(process.env.REDIS_PORT, 6379, 'REDIS_PORT') };
  private readonly queueName = process.env.QUEUE_NAME || 'instagram-collection';

  constructor(private readonly database: MongoDatabaseService, private readonly instagram: InstagramService,
    private readonly jev: JevService, private readonly events: ScrapingEventsService) {
    this.events.handle(event => handleScrapingEvent(event, this.database, this));
  }
  private get jobs() { return this.database.collection<Job>('jobs'); }

  private accountLane(account: string, lane: 'collection' | 'discovery' | 'analysis' | 'metrics') {
    const key = `${lane}:${validateUsername(account)}`;
    const existing = this.accountLanes.get(key);
    if (existing) return existing;
    const name = `${this.queueName}-account-${account}-${lane}`;
    const queue = new Queue(name, { connection: { ...this.redisConnection,
      maxRetriesPerRequest: 1, enableOfflineQueue: false } });
    const worker = new Worker(name, job => this.processJob(String(job.data.id), lane, account), {
      connection: { ...this.redisConnection, maxRetriesPerRequest: null }, concurrency: lane === 'collection' ? PUBLICATION_BATCH_SIZE : 1,
      ...(lane === 'collection' ? { limiter: { max: 1,
        duration: 1 } } : {}),
      lockDuration: 120_000, maxStalledCount: 2,
    });
    queue.on('error', () => this.log.warn({ account, lane }, 'Account queue reconnecting'));
    worker.on('error', () => this.log.warn({ account, lane }, 'Account worker reconnecting'));
    worker.on('failed', () => this.log.warn({ account, lane }, 'Account worker interrupted'));
    const created = { queue, worker };
    this.accountLanes.set(key, created);
    return created;
  }

  private async accountFor(kind: JobKind, target: string): Promise<string | undefined> {
    if (['profile', 'profile_posts', 'metrics', 'social', 'analysis'].includes(kind)) {
      const registration = await this.database.collection<Document & { _id: string }>('registered_profiles')
        .findOne({ _id: `instagram:${target}`, enabled: true }, { projection: { username: 1 } });
      return registration ? target : undefined;
    }
    if (!['post', 'reel', 'comments', 'likes'].includes(kind)) return undefined;
    const post = await this.database.collection<{ _id: string; sourceKeys?: string[] }>('posts')
      .findOne({ _id: target }, { projection: { sourceKeys: 1 } });
    for (const source of post?.sourceKeys ?? []) if (source.startsWith('profile:')) {
      const username = source.slice(8);
      if (await this.database.collection<Document & { _id: string }>('registered_profiles')
        .findOne({ _id: `instagram:${username}`, enabled: true }, { projection: { _id: 1 } })) return username;
    }
    return undefined;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (process.env.COLLECTION_ENABLED === 'false') return;
    const connection = this.redisConnection;
    const name = this.queueName;
    this.queue = new Queue(name, { connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false } });
    this.analysisQueue = new Queue(`${name}-analysis`, { connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false } });
    this.metricsQueue = new Queue(`${name}-metrics`, { connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false } });
    this.queue.on('error', () => this.log.warn('Redis unavailable; requests remain in MongoDB'));
    this.analysisQueue.on('error', () => this.log.warn('Analysis queue unavailable; jobs remain in MongoDB'));
    this.metricsQueue.on('error', () => this.log.warn('Metrics queue unavailable; jobs remain in MongoDB'));
    this.worker = new Worker(name, job => this.processJob(String(job.data.id)), {
      connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 1,
      limiter: { max: 1, duration: 1 },
      lockDuration: 120_000, maxStalledCount: 2,
    });
    this.worker.on('error', () => this.log.warn('Redis worker reconnecting'));
    this.worker.on('failed', () => this.log.warn('Worker interrupted; MongoDB outbox will resubmit'));
    this.analysisWorker = new Worker(`${name}-analysis`, job => this.processJob(String(job.data.id), 'analysis'), {
      connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 1,
      lockDuration: 120_000, maxStalledCount: 2,
    });
    this.analysisWorker.on('error', () => this.log.warn('Analysis worker reconnecting'));
    this.analysisWorker.on('failed', () => this.log.warn('Analysis worker interrupted; MongoDB outbox will resubmit'));
    this.metricsWorker = new Worker(`${name}-metrics`, job => this.processJob(String(job.data.id), 'metrics'), {
      connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 1,
      lockDuration: 120_000, maxStalledCount: 2,
    });
    this.metricsWorker.on('error', () => this.log.warn('Metrics worker reconnecting'));
    this.metricsWorker.on('failed', () => this.log.warn('Metrics worker interrupted; MongoDB outbox will resubmit'));
    const registrations = await this.database.collection('registered_profiles').find({ enabled: true },
      { projection: { username: 1 } }).toArray();
    for (const registration of registrations)
      await this.prioritizeRegisteredPosts(String(registration.username));
    await this.removePrematureRegisteredJobs();
    for (const registration of registrations) {
      const username = String(registration.username);
      const profile = await this.database.collection<Document & { _id: string }>('profiles').findOne({ _id: username },
        { projection: { discoveryComplete: 1, profileMappedAt: 1 } });
      const lastDiscovery = await this.jobs.findOne({ kind: { $in: ['profile', 'profile_posts'] }, target: username },
        { sort: { created_at: -1 }, projection: { state: 1, last_error: 1 } });
      const activeDiscovery = await this.jobs.findOne({ kind: 'profile_posts', target: username,
        state: { $in: ['queued', 'running'] } }, { projection: { _id: 1 } });
      if (profile?.profileMappedAt && profile.discoveryComplete !== true && !activeDiscovery) {
        await this.events.emit({ type: 'profile.mapped', username,
          limit: Math.min(2000, positiveInteger(process.env.PROFILE_DISCOVERY_LIMIT, 2000, 'PROFILE_DISCOVERY_LIMIT')) });
        this.log.info({ event: 'profile_discovery_resumed', username, reason: lastDiscovery?.last_error ?? 'checkpoint' },
          'profile_discovery_resumed');
      }
      await this.enqueueInitialAnalysis(username);
    }
    this.timer = setInterval(() => this.tick(), 5000);
    this.timer.unref();
    this.tick();
  }

  wake(): void { this.tick(); }
  private tick(): void {
    if (this.stopping) return;
    if (this.active) { this.wakePending = true; return; }
    this.active = this.dispatch().catch(error => this.log.warn({ error: error instanceof Error ? error.message : String(error) },
      'Queue temporarily unavailable; jobs remain persisted'))
      .finally(() => { this.active = undefined;
        if (this.wakePending) { this.wakePending = false; this.tick(); } });
  }
  private async pauseMs(account?: string): Promise<number> {
    const session = await this.instagram.readSessionStatus(account);
    if (session.state === 'blocked') return 60_000;
    return session.nextRetryAt ? Math.max(0, Date.parse(session.nextRetryAt) - Date.now()) : 0;
  }
  private async releaseStaleQueuePause(queue: Queue) {
    // Worker.rateLimit() persists a pool-wide delay. Once a login recovers, this
    // must not keep every account lane asleep; per-login gates remain authoritative.
    if (await this.pauseMs() === 0 && await queue.getRateLimitTtl() > 1000)
      await queue.removeRateLimitKey();
  }
  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.active;
    await this.worker?.close(true);
    await this.analysisWorker?.close(true);
    await this.metricsWorker?.close(true);
    await Promise.all([...this.accountLanes.values()].map(lane => lane.worker.close(true)));
    await this.queue?.close();
    await this.analysisQueue?.close();
    await this.metricsQueue?.close();
    await Promise.all([...this.accountLanes.values()].map(lane => lane.queue.close()));
  }

  async enqueueInitialAnalysis(username: string): Promise<void> {
    const name = validateUsername(username);
    const [profile, analysis, keyStatus] = await Promise.all([
      this.database.collection<Document & { _id: string }>('profiles').findOne({ _id: name }, { projection: { _id: 1 } }),
      this.database.models.analyses.findOne({ _id: `instagram:${name}` }, { _id: 1 }).lean(),
      this.jev.keyStatus(),
    ]);
    if (!profile || analysis || !keyStatus.configured) return;
    const previousInitialAttempt = await this.jobs.findOne({ kind: 'analysis', target: name,
      analysis_origin: 'initial' }, { projection: { _id: 1 } });
    if (!previousInitialAttempt) await this.enqueue('analysis', name, undefined, 'initial');
  }

  async enqueue(kind: JobKind, target = '', rawLimit?: string, analysisOrigin?: 'initial' | 'manual',
    preferredAccount?: string, eventId?: string) {
    const p = jobParameters(kind, target, rawLimit);
    const hash = eventId && createHash('sha256').update(eventId).digest('hex').slice(0, 32);
    const eventJobId = hash ? `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20)}` : undefined;
    if (eventJobId) {
      const previous = await this.jobs.findOne({ $or: [{ _id: eventJobId }, { sourceEventIds: eventId }] });
      if (previous) return this.accepted(previous, false);
    }
    const account = preferredAccount ?? await this.accountFor(kind, p.target);
    if (kind === 'profile' || kind === 'profile_posts') {
      const existing = eventId ? await this.jobs.findOneAndUpdate({ kind, target: p.target,
        state: { $in: ['queued', 'running'] } }, { $addToSet: { sourceEventIds: eventId } },
        { returnDocument: 'after', sort: { created_at: 1 } }) : await this.jobs.findOne({ kind, target: p.target,
        state: { $in: ['queued', 'running'] } }, { sort: { created_at: 1 } });
      if (existing) {
        if (account && existing.account !== account)
          await this.jobs.updateOne({ _id: existing._id }, { $set: { account } });
        return this.accepted(existing, false);
      }
    }
    const active = eventId ? await this.jobs.findOneAndUpdate({ dedupe_key: p.key,
      state: { $in: ['queued', 'running'] } }, { $addToSet: { sourceEventIds: eventId } },
      { returnDocument: 'after' }) : await this.jobs.findOne({ dedupe_key: p.key, state: { $in: ['queued', 'running'] } });
    if (active) {
      if (account && active.account !== account && active.state === 'queued' && !preferredAccount)
        await this.jobs.updateOne({ _id: active._id, state: 'queued' }, { $set: { account } });
      if (kind === 'analysis' && analysisOrigin === 'manual' && active.analysis_origin !== 'manual')
        await this.jobs.updateOne({ _id: active._id }, { $set: { analysis_origin: 'manual' } });
      return this.accepted(active, false);
    }
    let priority = kind === 'metrics' || kind === 'profile' || kind === 'profile_posts' || kind === 'term' || kind === 'feed' ? 1 : kind === 'social' || kind === 'analysis' ? 2 : 10;
    if (kind === 'profile' && account && !await this.database.collection<{ _id: string }>('profiles').findOne({ _id: p.target },
      { projection: { _id: 1 } })) priority = 0;
    if (priority === 10) {
      const post = await this.database.collection<Document & { _id: string; sourceKeys?: string[] }>('posts')
        .findOne({ _id: target }, { projection: { sourceKeys: 1 } });
      if (post?.sourceKeys?.some((s: string) => s.startsWith('profile:') || s.startsWith('term:'))) priority = 5;
      for (const source of post?.sourceKeys ?? []) if (source.startsWith('profile:')) {
        if (await this.database.collection<Document & { _id: string }>('registered_profiles')
          .findOne({ _id: `instagram:${source.slice(8)}`, enabled: true })) { priority = 1; break; }
      }
    }
    if (kind === 'media') priority = 2;
    const created = iso();
    const retryPost = ['post', 'reel', 'comments'].includes(kind) ? await this.database.collection<{ _id: string;
      collectionRetryAt?: string }>('posts').findOne({ _id: p.target },
      { projection: { collectionRetryAt: 1 } }) : null;
    const job: Job = { _id: eventJobId ?? randomUUID(), id: '', kind: p.kind, target: p.target, item_limit: p.limit,
      dedupe_key: p.key, state: 'queued', attempts: 0, max_attempts: this.maxAttempts,
      available_at: retryPost?.collectionRetryAt && retryPost.collectionRetryAt > created
        ? retryPost.collectionRetryAt : created, lease_until: null, owner: null, priority, last_error: null,
      request_id: requestContext.getStore()?.requestId, analysis_origin: kind === 'analysis' ? analysisOrigin : undefined,
      account,
      ...(eventId ? { sourceEventIds: [eventId] } : {}),
      created_at: created, updated_at: created };
    job.id = job._id;
    try { await this.jobs.insertOne(job); }
    catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const concurrent = await this.jobs.findOne({ $or: [
        ...(eventJobId ? [{ _id: eventJobId }] : []),
        { dedupe_key: p.key, state: { $in: ['queued', 'running'] } },
      ] });
      if (!concurrent) throw error;
      return this.accepted(concurrent, false);
    }
    return this.accepted(job);
  }

  async prioritizeRegisteredPosts(username: string): Promise<void> {
    const targets = await this.database.collection('posts').find({ sourceKeys: `profile:${username}` },
      { projection: { shortcode: 1 } }).toArray();
    if (targets.length) await this.jobs.updateMany({ kind: { $in: ['post', 'reel', 'comments'] },
      target: { $in: targets.map(row => row.shortcode) }, state: 'queued' }, { $set: { priority: 1 } });
  }

  async cancelProfileJobs(username: string): Promise<void> {
    const name = validateUsername(username);
    await this.jobs.updateMany({ state: 'queued', $or: [
      { account: name }, { target: name, kind: { $in: ['profile', 'profile_posts', 'metrics', 'analysis', 'social'] } },
    ] }, { $set: { state: 'completed', result: { status: 'profile_removed' }, updated_at: iso() } });
  }

  private registeredPlan() {
    // Concurrent workers can share an in-flight read; the next call after it
    // completes must read fresh publication and pause state again.
    return this.planning ??= this.buildRegisteredPlan().finally(() => { this.planning = undefined; });
  }

  private async buildRegisteredPlan() {
    const registered = await this.database.collection('registered_profiles').find({ enabled: true },
      { projection: { username: 1 } }).toArray();
    const blocked = new Set<string>();
    const allowed = new Map<string, JobKind>();
    const ownerByTarget = new Map<string, string>();
    const paused = new Set<string>();
    for (const row of registered) {
      const username = String(row.username);
      const posts = await this.database.collection('posts').find({ sourceKeys: `profile:${username}` },
        { projection: { shortcode: 1, type: 1, 'media.imageUrl': 1, 'media.fetchedAt': 1, 'media.metrics': 1,
          'preview.metrics': 1, lastSeen: 1, 'coverage.comments.status': 1, 'coverage.comments.collected': 1,
          'coverage.replies.status': 1, collectionFinalizedAt: 1, 'publishedSnapshot.publishedAt': 1, isDeleted: 1,
          refreshRequestedAt: 1, collectionFailedAt: 1, collectionRetryAt: 1 } }).toArray();
      for (const post of posts) {
        (post as typeof post & { collectedCommentCount: number }).collectedCommentCount =
          Number((post as any).coverage?.comments?.collected ?? 0);
      }
      for (const post of posts) blocked.add(String(post.shortcode));
      const snapshot = await this.database.collection<{ _id: string; discoveryComplete?: boolean; links?: Profile['links']; discoveryBatch?: Profile['discoveryBatch'] }>('profiles').findOne({ _id: username },
        { projection: { 'links.shortcode': 1, 'links.type': 1, 'links.url': 1,
          'discoveryBatch.pendingShortcodes': 1 } });
      // The persisted publications are the collection source, even if discovery's
      // profile snapshot was interrupted before saving its full link list.
      const links = [...(snapshot?.links ?? [])];
      const linked = new Set(links.map(link => link.shortcode));
      for (const post of posts) if (!linked.has(String(post.shortcode)) && !post.isDeleted) {
        const type = post.type === 'reel' ? 'reel' as const : 'post' as const;
        links.push({ shortcode: String(post.shortcode), type,
          url: `https://www.instagram.com/${type === 'reel' ? 'reel' : 'p'}/${post.shortcode}/` });
      }
      if (!links.length) continue;
      const progress = await this.database.collection<{ _id: string; pausedUntil?: string; targetCompleted?: number }>('profile_collection_progress').findOne({ _id: username },
        { projection: { pausedUntil: 1, targetCompleted: 1 } });
      if (progress?.pausedUntil && progress.pausedUntil > iso()) { paused.add(username); continue; }
      const completed = posts.filter(post => post.collectionFinalizedAt).length;
      const batch = new Set(snapshot?.discoveryBatch?.pendingShortcodes ?? []);
      const ordered = [...links.filter(link => batch.has(link.shortcode)),
        ...links.filter(link => !batch.has(link.shortcode))];
      let remaining = ordered;
      for (let slot = 0; slot < PUBLICATION_BATCH_SIZE; slot++) {
        const next = nextProfilePublication(remaining, posts as any,
          !progress?.targetCompleted || completed < progress.targetCompleted);
        if (!next) break;
        remaining = remaining.filter(link => link.shortcode !== next.target);
        if (!allowed.has(next.target)) {
          allowed.set(next.target, next.kind);
          ownerByTarget.set(next.target, username);
        }
      }
    }
    return { blocked, allowed, ownerByTarget, paused };
  }

  private async removePrematureRegisteredJobs(): Promise<void> {
    if (!this.queue) return;
    const plan = await this.registeredPlan();
    const waiting = await this.queue.getJobs(['waiting', 'prioritized', 'delayed'], 0, 10000);
    if (!waiting.length) return;
    const ids = waiting.map(job => String(job.data.id));
    const jobs = await this.jobs.find({ _id: { $in: ids } }, { projection: { _id: 1, kind: 1, target: 1 } }).toArray();
    const byId = new Map(jobs.map(job => [job._id, job]));
    for (const queued of waiting) {
      const job = byId.get(String(queued.data.id));
      if (job && ['post', 'reel', 'comments'].includes(job.kind) && plan.blocked.has(job.target) && plan.allowed.get(job.target) !== job.kind)
        await queued.remove().catch(() => undefined);
    }
  }

  private accepted(job: Job, logEvent = true) {
    if (logEvent) this.log.info({ event: 'job_accepted', jobId: job.id, kind: job.kind, state: job.state }, 'job_accepted');
    return { id: job.id, state: job.state, statusUrl: `/jobs/${job.id}`, createdAt: job.created_at };
  }
  private validateId(id: string) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) throw new BadRequestException('Invalid job ID');
  }
  async get(id: string) {
    this.validateId(id);
    const job = await this.jobs.findOne({ _id: id });
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }
  async list() { return this.jobs.find().sort({ created_at: -1 }).limit(100).toArray(); }
  async retry(id: string) {
    const job = await this.get(id);
    if (job.state !== 'failed') throw new BadRequestException('Only failed jobs can be retried');
    return this.enqueue(job.kind, job.target, String(job.item_limit), job.analysis_origin);
  }

  async dispatch(): Promise<void> {
    const { queue, analysisQueue, metricsQueue } = this;
    if (!queue || !analysisQueue || !metricsQueue) return;
    const plan = await this.registeredPlan();
    for (const [target, kind] of plan.allowed) {
      const account = plan.ownerByTarget.get(target);
      if (await this.pauseMs(account) > 0) continue;
      const limit = Math.min(1000, positiveInteger(process.env.MONITOR_ENGAGEMENT_LIMIT, 1000, 'MONITOR_ENGAGEMENT_LIMIT'));
      await this.enqueue(kind, target, String(limit), undefined, account);
    }
    const at = iso();
    // Resume tasks waiting for an available login, but preserve explicit rate-limit deadlines.
    const poolStatus = await this.instagram.readSessionStatus();
    if ('logins' in poolStatus && poolStatus.logins.some(status => loginAvailable(status, 'collection')))
      await this.jobs.updateMany({ state: 'queued', last_error: { $in: ['instagram_logins_unavailable'] },
        available_at: { $gt: at } }, { $set: { available_at: at, updated_at: at, last_error: null } });
    // Recover metric readings after a worker restart; transient failures must never
    // exhaust the retry budget and silently stop the hourly collection.
    const recoveredMetrics = await recoverMetricJobs(this.database, this.maxAttempts, at);
    if (recoveredMetrics) this.log.info({ event: 'profile_metric_jobs_recovered', recovered: recoveredMetrics },
      'profile_metric_jobs_recovered');
    await this.jobs.updateMany({ kind: { $ne: 'metrics' }, state: 'running', lease_until: { $lt: at },
      $expr: { $gte: ['$attempts', '$max_attempts'] } },
      { $set: { state: 'failed', last_error: 'worker_interrupted', owner: null, lease_until: null, updated_at: at } });
    const ready: Filter<Job> = { attempts: { $lt: this.maxAttempts },
      $or: [{ state: 'queued', available_at: { $lte: at } }, { state: 'running', lease_until: { $lt: at } }] };
    // Each lane gets its own dispatch window so a large collection backlog cannot hide analysis jobs.
    const accounts = await this.database.collection('registered_profiles').find({ enabled: true },
      { projection: { username: 1 } }).toArray();
    const allowedTargets = [...plan.allowed.keys()];
    const [selectedDue, collectionDue, analysisDue, metricsDue, ...accountDue] = await Promise.all([
      allowedTargets.length ? this.jobs.find({ ...ready, target: { $in: allowedTargets },
        kind: { $in: ['post', 'reel', 'comments'] } }).sort({ priority: 1, created_at: 1 }).limit(100).toArray()
        : Promise.resolve([]),
      this.jobs.find({ ...ready, kind: { $nin: ['analysis', 'metrics'] }, account: { $exists: false } })
        .sort({ priority: 1, created_at: 1 }).limit(100).toArray(),
      this.jobs.find({ ...ready, kind: 'analysis', account: { $exists: false } })
        .sort({ priority: 1, created_at: 1 }).limit(50).toArray(),
      this.jobs.find({ ...ready, kind: 'metrics', account: { $exists: false } })
        .sort({ priority: 1, created_at: 1 }).limit(50).toArray(),
      ...accounts.flatMap(({ username }) => [
        this.jobs.find({ ...ready, account: String(username), kind: 'metrics' })
          .sort({ created_at: 1 }).limit(5).toArray(),
        this.jobs.find({ ...ready, account: String(username), kind: { $in: ['profile', 'profile_posts', 'analysis', 'social'] } })
          .sort({ priority: 1, created_at: 1 }).limit(5).toArray(),
        ...(allowedTargets.length ? [this.jobs.find({ ...ready, account: String(username),
          target: { $in: allowedTargets }, kind: { $in: ['post', 'reel', 'comments'] } })
          .sort({ priority: 1, created_at: 1 }).limit(PUBLICATION_BATCH_SIZE).toArray()] : []),
      ]),
    ]);
    const due = [...new Map([...selectedDue, ...accountDue.flat(), ...analysisDue, ...metricsDue, ...collectionDue]
      .map(row => [row._id ?? row.id, row])).values()];
    const groups = new Map<string, Job[]>();
    for (const row of due) {
      const key = row.account ?? 'default';
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    await Promise.all([...groups].map(async ([dispatchAccount, rows]) => {
      try { for (const row of rows) {
      if (['post', 'reel', 'comments'].includes(row.kind) && plan.blocked.has(row.target) && plan.allowed.get(row.target) !== row.kind) continue;
      const lane = row.kind === 'analysis' ? 'analysis' : row.kind === 'metrics' ? 'metrics'
        : ['profile', 'profile_posts'].includes(row.kind) ? 'discovery' : 'collection';
      const account = ['post', 'reel', 'comments'].includes(row.kind)
        ? plan.ownerByTarget.get(row.target) ?? row.account ?? await this.accountFor(row.kind, row.target)
        : row.account ?? await this.accountFor(row.kind, row.target);
      // Keep the work in Mongo until the account's deadline, without occupying a worker.
      if (lane !== 'analysis' && await this.pauseMs(account) > 0) continue;
      if (account && row.account !== account) {
        if (row.account) {
          const oldLaneJob = await this.accountLane(row.account, lane).queue.getJob(row.id);
          if (oldLaneJob) {
            const oldState = await oldLaneJob.getState();
            if (oldState === 'active') continue;
            if (['waiting', 'prioritized', 'delayed'].includes(oldState))
              await oldLaneJob.remove().catch(() => undefined);
          }
        }
        await this.jobs.updateOne({ _id: row._id, state: 'queued' }, { $set: { account } });
      }
      const defaultQueue = lane === 'analysis' ? analysisQueue : lane === 'metrics' ? metricsQueue : queue;
      const destination = account ? this.accountLane(account, lane).queue : defaultQueue;
      if (lane !== 'analysis' && typeof destination.getRateLimitTtl === 'function')
        await this.releaseStaleQueuePause(destination);
      if (account) {
        const oldJob = await defaultQueue.getJob(row.id);
        if (oldJob && ['waiting', 'prioritized', 'delayed'].includes(await oldJob.getState()))
          await oldJob.remove().catch(() => undefined);
      }
      const existing = await destination.getJob(row.id);
      if (existing) {
        const state = await existing.getState();
        if ((state === 'waiting' || state === 'prioritized') && existing.priority !== row.priority)
          await existing.changePriority({ priority: row.priority });
        if (state !== 'completed' && state !== 'failed') continue;
        await existing.remove();
      }
      await destination.add(row.kind === 'analysis' ? 'analyze' : row.kind === 'metrics' ? 'measure' : 'collect', { id: row.id }, {
        jobId: row.id, priority: row.priority, attempts: 1,
        removeOnComplete: { count: 1000 }, removeOnFail: { count: 1000 },
      });
      } } catch (error) {
        this.log.warn({ event: 'account_dispatch_deferred', account: dispatchAccount,
          error: error instanceof Error ? error.message : String(error) }, 'account_dispatch_deferred');
      }
    }));
    if (await this.pauseMs() === 0) {
      await this.enqueueDiscovered(plan.blocked);
      await this.enqueueExpiredMedia();
    }
  }

  private async enqueueExpiredMedia() {
      if (Date.now() < this.mediaScanAfter) return;
      this.mediaScanAfter = Date.now() + 60_000;
      const candidates = this.database.collection('posts').find({ 'media.imageUrl': { $type: 'string' },
        geographicStatus: { $ne: 'excluded' } }, { projection: { 'media.imageUrl': 1,
          'publishedSnapshot.media.imageUrl': 1, imageUrlRefreshAt: 1 } }).batchSize(50);
      let renewed = 0;
      for await (const post of candidates) {
        if (renewed >= 2) break;
        const source = post.publishedSnapshot?.media?.imageUrl ?? post.media?.imageUrl;
        let expires = NaN;
        try { const value = new URL(source).searchParams.get('oe'); if (value) expires = parseInt(value, 16) * 1000; } catch {}
        if (!Number.isFinite(expires) || expires > Date.now() + 3600000 ||
            post.imageUrlRefreshAt && Date.parse(post.imageUrlRefreshAt) > Date.now() - 3600000) continue;
        await this.enqueue('media', String(post._id));
        await this.database.collection('posts').updateOne({ _id: post._id }, { $set: { imageUrlRefreshAt: iso() } });
        renewed++;
      }
  }

  private async enqueueDiscovered(blocked: Set<string>): Promise<void> {
    const enabled = await this.database.collection('monitors').find({ enabled: true },
      { projection: { kind: 1, username: 1, id: 1 } }).toArray();
    const registered = await this.database.collection('registered_profiles').find({ enabled: true },
      { projection: { username: 1 } }).toArray();
    const sources = [...enabled.filter(m => m.kind === 'feed').map(() => 'feed'),
      ...enabled.filter(m => m.kind === 'profile').map(m => `profile:${m.username}`),
      ...enabled.filter(m => m.kind === 'term').map(m => `term:${m.id}`),
      ...registered.map(m => `profile:${m.username}`)];
    const terms = enabled.filter(m => m.kind === 'term').map(m => m.id);
    if (!sources.length && !terms.length) return;
    const posts = await this.database.collection('posts').find({
      collectionRequestedAt: { $exists: false }, geographicStatus: { $ne: 'excluded' },
      shortcode: { $nin: [...blocked] },
      $or: [{ sourceKeys: { $in: sources } }, { 'termMatches.id': { $in: terms } }],
    }, { projection: { shortcode: 1, type: 1 } }).sort({ firstSeen: -1 }).limit(20).toArray();
    if (!posts.length) return;
    const limit = Math.min(1000, positiveInteger(process.env.MONITOR_ENGAGEMENT_LIMIT, 1000, 'MONITOR_ENGAGEMENT_LIMIT'));
    for (const post of posts) {
      if (blocked.has(String(post.shortcode))) continue;
      await this.enqueue(post.type, String(post.shortcode), String(limit));
      await this.database.collection('posts').updateOne({ _id: post._id, collectionRequestedAt: { $exists: false } },
        { $set: { collectionRequestedAt: iso() } });
    }
  }

  async processJob(id: string, lane: 'collection' | 'discovery' | 'analysis' | 'metrics' = 'collection',
    laneAccount?: string): Promise<void> {
    const pending = await this.jobs.findOne({ _id: id }, { projection: { kind: 1, target: 1, account: 1 } });
    if (laneAccount && pending?.account !== laneAccount) return;
    // Ignore profile messages left in the old collection lane after migration.
    if (laneAccount && pending && ['profile', 'profile_posts'].includes(pending.kind) && lane !== 'discovery') return;
    const account = pending?.account ?? (pending ? await this.accountFor(pending.kind, pending.target) : undefined);
    const pause = lane === 'analysis' ? 0 : await this.pauseMs(account);
    if (pause > 0) {
      const worker = account ? this.accountLanes.get(`${lane}:${account}`)?.worker :
        lane === 'metrics' ? this.metricsWorker : this.worker;
      if (worker) { await worker.rateLimit(pause); throw Worker.RateLimitError(); }
      return;
    }
    if (pending && ['post', 'reel', 'comments'].includes(pending.kind)) {
      const plan = await this.registeredPlan();
      if (plan.blocked.has(pending.target) && plan.allowed.get(pending.target) !== pending.kind) return;
      if (plan.blocked.has(pending.target) && plan.ownerByTarget.get(pending.target) !== pending.account) return;
    }
    const at = iso();
    const claimed = await this.jobs.findOneAndUpdate({ _id: id, attempts: { $lt: this.maxAttempts },
      $or: [{ state: 'queued', available_at: { $lte: at } }, { state: 'running', lease_until: { $lt: at } }] },
    { $set: { state: 'running', owner: this.owner, lease_until: later(90), updated_at: at },
      $inc: { attempts: 1 } }, { returnDocument: 'after' });
    const job = claimed;
    if (!job) return;
    const resource = ['post', 'reel', 'comments', 'media', 'likes'].includes(job.kind)
      ? `publication:${job.target}` : ['profile', 'metrics', 'profile_posts'].includes(job.kind)
        ? `profile:${job.target}:${job.kind === 'profile_posts' ? 'discovery' : 'metadata'}` : undefined;
    if (resource && !await reserveWork(this.database, resource, this.owner, job.id)) {
      await this.jobs.updateOne({ _id: job.id, owner: this.owner, state: 'running' }, {
        $set: { state: 'queued', owner: null, lease_until: null, available_at: later(1) }, $inc: { attempts: -1 },
      });
      return;
    }
    const started = Date.now();
    const log = this.log.child({ jobId: job.id, kind: job.kind, target: job.target,
      account: account ?? 'default', workerLane: lane, requestId: job.request_id, attempt: job.attempts });
    log.info({ event: 'job_started' }, 'job_started');
    const heartbeat = setInterval(() => {
      if (resource) void renewWork(this.database, resource, this.owner, job.id).catch(() => undefined);
      void this.jobs.updateOne({ _id: job.id, owner: this.owner, state: 'running' },
        { $set: { lease_until: later(90) } }).catch(() => undefined);
    }, 15_000);
    heartbeat.unref();
    try {
      let result: unknown;
      const collect = <Result>(operation: () => Promise<Result>) =>
        this.instagram.runForAccount(account, operation, lane === 'metrics' ? 'metrics' : 'collection',
          job.kind === 'profile_posts' ? 'discovery' : ['profile', 'metrics'].includes(job.kind) ? 'metadata' : 'comments');
      switch (job.kind) {
        case 'profile': {
          const registration = await this.database.collection('registered_profiles')
            .findOne({ _id: `instagram:${job.target}`, enabled: true } as any);
          const metadata = registration && await this.database.collection('profiles')
            .findOne({ _id: job.target } as any, { projection: { profileMappedAt: 1 } });
          if (registration && !metadata?.profileMappedAt) {
            result = { status: 'delegated_to_initial_profile', queued: false };
            break;
          }
          if (registration && metadata?.profileMappedAt) {
            result = { status: 'metadata_already_mapped' };
            await this.events.emit({ type: 'profile.mapped', username: job.target, limit: job.item_limit });
            break;
          }
          result = await collect(() => this.instagram.profile(job.target, String(job.item_limit)));
          if (await this.database.collection<Document & { _id: string }>('registered_profiles')
              .findOne({ _id: `instagram:${job.target}`, enabled: true }))
            await this.enqueueInitialAnalysis(job.target);
          if (registration) await this.events.emit({ type: 'profile.mapped', username: job.target,
            limit: job.item_limit });
          else await this.enqueue('profile_posts', job.target, String(job.item_limit));
          log.info({ event: 'profile_phase_completed', phase: 'metadata', nextPhase: 'publications' },
            'profile_phase_completed');
          break;
        }
        case 'profile_posts': {
          const metadata = await this.database.collection<{ _id: string; profileMappedAt?: string }>('profiles')
            .findOne({ _id: job.target }, { projection: { profileMappedAt: 1 } });
          if (!metadata?.profileMappedAt) {
            const registered = await this.database.collection('registered_profiles')
              .findOne({ _id: `instagram:${job.target}`, enabled: true } as any);
            if (!registered) await this.enqueue('profile', job.target, String(job.item_limit));
            await this.jobs.updateOne({ _id: job.id, owner: this.owner, state: 'running' }, {
              $set: { state: 'queued', owner: null, lease_until: null,
                available_at: later(5), updated_at: iso() }, $inc: { attempts: -1 },
            });
            log.info({ event: 'profile_phase_waiting', phase: 'publications', prerequisite: 'metadata' },
              'profile_phase_waiting');
            return;
          }
          result = await collect(() => this.instagram.profilePosts(job.target, String(job.item_limit)));
          const registered = await this.database.collection<Document & { _id: string }>('registered_profiles')
            .findOne({ _id: `instagram:${job.target}`, enabled: true });
          if (registered) await this.enqueueInitialAnalysis(job.target);
          if (!(result as Profile).discoveryComplete) {
            await this.prioritizeRegisteredPosts(job.target);
            await this.jobs.updateOne({ _id: job.id, owner: this.owner, state: 'running' }, {
              $set: { state: 'queued', result, owner: null, lease_until: null,
                available_at: later(5), updated_at: iso() }, $inc: { attempts: -1 },
            });
            log.info({ event: 'profile_discovery_continues', discovered: (result as Profile).discoveredCount,
              expected: (result as Profile).counts?.posts, durationMs: Date.now() - started,
              retryInSeconds: 5 }, 'profile_discovery_continues');
            await this.events.emit({ type: 'discovery.continued', username: job.target });
            return;
          }
          await this.prioritizeRegisteredPosts(job.target);
          log.info({ event: 'profile_phase_completed', phase: 'publications', nextPhase: 'comments' },
            'profile_phase_completed');
          break;
        }
        case 'metrics': {
          const latest = await this.database.models.metrics.findOne(dedicatedMetricFilter(job.target))
            .sort({ capturedAt: -1 }).lean();
          result = metricCollectionDue(latest?.capturedAt)
            ? await collect(() => this.instagram.metrics(job.target))
            : { status: 'already_collected', capturedAt: latest?.capturedAt };
          if ('followers' in (result as object))
            log.info({ event: 'profile_metric_collected', ...(result as object), durationMs: Date.now() - started },
              'profile_metric_collected');
          break;
        }
        case 'analysis': {
          if (job.account && !await this.database.collection<Document & { _id: string }>('registered_profiles')
            .findOne({ _id: `instagram:${job.account}`, enabled: true }, { projection: { _id: 1 } })) {
            result = { status: 'profile_removed' };
            break;
          }
          const profile = await this.database.collection<Document & { _id: string }>('profiles').findOne({ _id: job.target });
          if (!profile) throw new NotFoundException('Profile capture not found');
          const manualRequest = job.analysis_origin === 'manual' || !!await this.jobs.findOne({ _id: job.id,
            analysis_origin: 'manual' }, { projection: { _id: 1 } });
          const alreadyAnalyzed = !manualRequest &&
            await this.database.models.analyses.findOne({ _id: `instagram:${job.target}` }, { _id: 1 }).lean();
          result = alreadyAnalyzed ? { status: 'already_analyzed' } :
            await this.jev.analyze(profile as unknown as import('./instagram.types').Profile, manualRequest);
          break;
        }
        case 'feed': result = await collect(() => this.instagram.feed(String(job.item_limit))); break;
        case 'post': result = await collect(() => this.instagram.analyze(job.target, 'post', String(job.item_limit))); break;
        case 'reel': result = await collect(() => this.instagram.analyze(job.target, 'reel', String(job.item_limit))); break;
        case 'media': result = await collect(() => this.instagram.refreshImages(job.target)); break;
        case 'comments': result = await collect(() => this.instagram.comments(job.target, String(job.item_limit))); break;
        case 'likes': result = await collect(() => this.instagram.likes(job.target, String(job.item_limit))); break;
        case 'term': result = await collect(() => this.instagram.searchTerm(job.target, String(job.item_limit))); break;
        case 'social': result = await collect(() => this.instagram.relationships(job.target)); break;
      }
      await this.jobs.updateOne({ _id: job.id, owner: this.owner, state: 'running' },
        { $set: { state: 'completed', result, last_error: null, owner: null, lease_until: null, updated_at: iso() } });
      const comments = job.kind === 'comments'
        ? result as import('./instagram.types').CommentsResult
        : job.kind === 'post' || job.kind === 'reel'
          ? (result as import('./instagram.types').MediaAnalysis).comments : null;
      if (['post', 'reel', 'comments'].includes(job.kind)) {
        const complete = await this.finalizeRegisteredPost(job.target);
        const progress = await this.database.collection('posts').findOne({ shortcode: job.target },
          { projection: { 'media.metrics.commentCount': 1, coverage: 1, mappingRetry: 1 } });
        log.info({ event: 'publication_mapping_progress', complete,
          collectedComments: progress?.coverage?.comments?.collected ?? 0,
          expectedComments: progress?.media?.metrics?.commentCount ?? null,
          commentsStatus: progress?.coverage?.comments?.status,
          repliesStatus: progress?.coverage?.replies?.status,
          reason: progress?.coverage?.comments?.reason,
          hasCursor: Boolean(progress?.coverage?.comments?.nextCursor) }, 'publication_mapping_progress');
        if (!complete && comments) {
          const retry = mappingRetry(comments, progress?.media?.metrics?.commentCount ?? null, progress?.mappingRetry);
          const retryAt = later(retry.delaySeconds);
          await this.database.collection<{ _id: string }>('posts').updateOne({ _id: job.target },
            { $set: { collectionRetryAt: retryAt, mappingRetry: {
              fingerprint: retry.fingerprint, stalledAttempts: retry.stalledAttempts } } });
          log.info({ event: 'publication_mapping_retry', stalledAttempts: retry.stalledAttempts,
            retryInSeconds: retry.delaySeconds }, 'publication_mapping_retry');
          if (account) await this.events.emit({ type: 'comments.requested', username: account,
            shortcode: job.target, limit: job.item_limit });
          else await this.enqueue('comments', job.target, String(job.item_limit));
        }
        if (complete && account) await this.events.emit({ type: 'comments.completed', username: account,
          shortcode: job.target });
      }
      const outcome = result as { partial?: boolean; status?: string; comments?: { partial?: boolean };
        likes?: { partial?: boolean }; followers?: { status?: string }; following?: { status?: string } };
      const partial = !!(outcome?.partial || outcome?.comments?.partial || outcome?.likes?.partial ||
        outcome?.status === 'unavailable' || outcome?.followers?.status !== undefined && outcome.followers.status !== 'complete' ||
        outcome?.following?.status !== undefined && outcome.following.status !== 'complete');
      log.info({ event: 'job_completed', durationMs: Date.now() - started, partial }, 'job_completed');
    } catch (error) {
      const body = error instanceof HttpException ? error.getResponse() : null;
      if (body && typeof body === 'object' && 'reason' in body && body.reason === 'profile_removed') {
        await this.jobs.updateOne({ _id: job.id, owner: this.owner, state: 'running' }, {
          $set: { state: 'completed', result: { status: 'profile_removed' }, owner: null,
            lease_until: null, updated_at: iso() },
        });
        log.info({ event: 'job_cancelled', reason: 'profile_removed' }, 'job_cancelled');
        return;
      }
      const authentication = body && typeof body === 'object' && 'code' in body &&
        ['instagram_challenge_required', 'instagram_authentication_failed'].includes(String(body.code));
      const permanent = error instanceof HttpException && [400, 404].includes(error.getStatus());
      const code = body && typeof body === 'object' && 'reason' in body ? String(body.reason)
        : body && typeof body === 'object' && 'code' in body ? String(body.code) : '';
      const scheduling = ['instagram_metrics_pending', 'instagram_operation_paused', 'instagram_request_budget_exhausted',
        'instagram_logins_unavailable', 'instagram_rate_limited', 'instagram_request_coordination_unavailable'].includes(code);
      const reason = authentication && 'reason' in body ? String(body.reason)
        : scheduling ? code : permanent ? 'instagram_content_unavailable' : 'collection_failed';
      const keepMetrics = job.kind === 'metrics' && !permanent;
      const failed = !authentication && !scheduling && (permanent || !keepMetrics && job.attempts >= job.max_attempts);
      const responseRetryAt = body && typeof body === 'object' && 'nextRetryAt' in body &&
        typeof body.nextRetryAt === 'string' ? Date.parse(body.nextRetryAt) : NaN;
      const responsePause = Number.isFinite(responseRetryAt) ? Math.max(0, responseRetryAt - Date.now()) : 0;
      const failures = Math.min(6, job.retry_failures ?? 0);
      const seconds = Math.max(scheduling ? 5 : Math.min(60 * 2 ** (keepMetrics ? failures : Math.max(0, job.attempts - 1)), 3600),
        Math.ceil(Math.max(responsePause, await this.pauseMs(account)) / 1000));
      await this.jobs.updateOne({ _id: job.id, owner: this.owner, state: 'running' }, {
        $set: { state: failed ? 'failed' : 'queued', last_error: reason, owner: null, lease_until: null,
          available_at: later(seconds), updated_at: iso() },
        ...(authentication || scheduling || keepMetrics ? { $inc: { attempts: -1,
          ...(keepMetrics && !scheduling ? { retry_failures: 1 } : {}) } } : {}),
      });
      if (failed && ['post', 'reel', 'comments'].includes(job.kind))
        await this.database.collection<{ _id: string }>('posts').updateOne({ _id: job.target },
          { $set: { collectionFailedAt: iso(), collectionRetryAt: later(Math.max(300, seconds)) } });
      const worker = account ? this.accountLanes.get(`${lane}:${account}`)?.worker :
        lane === 'metrics' ? this.metricsWorker : this.worker;
      if (authentication && worker && lane !== 'analysis') await worker.rateLimit(seconds * 1000);
      log[failed ? 'error' : 'warn']({ event: failed ? 'job_failed' : 'job_retry_scheduled',
        reason, durationMs: Date.now() - started, retryInSeconds: failed ? null : seconds }, 'job_finished_with_error');
      if (keepMetrics) log.warn({ event: 'profile_metric_delayed', reason,
        nextRetryAt: later(seconds), retriesPersisted: true }, 'profile_metric_delayed');
    } finally {
      clearInterval(heartbeat);
      if (resource) await releaseWork(this.database, resource, this.owner, job.id).catch(() => undefined);
      if (!this.stopping) this.tick();
    }
  }

  private async finalizeRegisteredPost(shortcode: string): Promise<boolean> {
    const posts = this.database.collection<{ _id: string; sourceKeys?: string[]; collectionFinalizedAt?: string;
      publishedSnapshot?: import('./publication-readiness').PublishedSnapshot;
      refreshRequestedAt?: string | null; collectionFailedAt?: string; media?: import('./instagram.types').Media;
      coverage?: Record<string, import('./instagram.types').CollectionCoverage> }>('posts');
    const post = await posts.findOne({ _id: shortcode }, { projection: { sourceKeys: 1,
      collectionFinalizedAt: 1, publishedSnapshot: 1, refreshRequestedAt: 1, media: 1, coverage: 1 } });
    if (!post) return false;
    const usernames: string[] = [];
    for (const key of (post.sourceKeys ?? []) as string[]) if (key.startsWith('profile:')) {
      const username = key.slice(8);
      if (await this.database.collection<{ _id: string }>('registered_profiles').findOne({ _id: `instagram:${username}`, enabled: true }))
        usernames.push(username);
    }
    if (!usernames.length) return true;
    const stored = await this.database.collection('comments').countDocuments({ shortcode,
      isPlaceholder: false, isDeleted: { $ne: true } });
    if (!publicationReady(post, stored)) return false;
    const finalizedAt = iso();
    const updated = await posts.updateOne({ _id: shortcode, media: post.media, coverage: post.coverage,
      refreshRequestedAt: post.refreshRequestedAt ?? null },
      { $set: { collectionFinalizedAt: finalizedAt, refreshRequestedAt: null,
        publishedSnapshot: { media: post.media!, coverage: post.coverage!,
          collectedCommentCount: stored, publishedAt: finalizedAt } },
        $unset: { collectionRetryAt: '', collectionFailedAt: '', mappingRetry: '' } });
    if (!updated.modifiedCount) return false;
    const obsolete = await this.jobs.find({ target: shortcode, kind: 'comments', state: 'queued' },
      { projection: { _id: 1 } }).toArray();
    if (obsolete.length) {
      await this.jobs.updateMany({ _id: { $in: obsolete.map(job => job._id) }, state: 'queued' },
        { $set: { state: 'completed', result: { status: 'already_complete' }, updated_at: iso() } });
      for (const job of obsolete) await (await this.queue?.getJob(job._id))?.remove().catch(() => undefined);
    }
    if (post.collectionFinalizedAt) return true;
    const progress = this.database.collection<{ _id: string; inBatch?: number; pausedUntil?: string | null;
      targetCompleted?: number }>('profile_collection_progress');
    for (const username of usernames) {
      const state = await progress.findOne({ _id: username });
      const inBatch = Number(state?.inBatch ?? 0) + 1;
      await progress.updateOne({ _id: username }, { $set: {
        inBatch: inBatch >= 5 ? 0 : inBatch,
        pausedUntil: new Date(Date.now() + 5000).toISOString(),
        lastShortcode: shortcode, updatedAt: iso(),
      } }, { upsert: true });
      if (state?.targetCompleted) {
        const completed = await posts.countDocuments({ sourceKeys: `profile:${username}`,
          collectionFinalizedAt: { $exists: true } });
        if (completed >= state.targetCompleted) {
          await progress.updateOne({ _id: username, targetCompleted: state.targetCompleted },
            { $unset: { targetCompleted: '' } });
          await this.enqueue('profile', username);
        }
      }
    }
    return true;
  }
}
