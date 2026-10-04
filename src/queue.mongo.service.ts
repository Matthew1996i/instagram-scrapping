import { BadRequestException, HttpException, Injectable, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import type { Document, Filter } from 'mongodb';
import { MongoDatabaseService } from './database.mongo.service';
import { InstagramService } from './instagram.service';
import { positiveInteger, validateShortcode, validateUsername } from './config';
import { logger, requestContext } from './logging';
import { JevService } from './jev.service';
import { nextProfilePublication } from './profile-collection-plan';
import { publicationReady } from './publication-readiness';
import { dedicatedMetricFilter, metricCollectionDue } from './profile-metrics';
import { mappingRetry } from './mapping-retry';
import type { Profile } from './instagram.types';

export type JobKind = 'profile' | 'feed' | 'post' | 'reel' | 'comments' | 'likes' | 'term' | 'social' | 'analysis' | 'metrics';
type Job = Document & { _id: string; id: string; kind: JobKind; target: string; item_limit: number;
  dedupe_key: string; state: 'queued' | 'running' | 'completed' | 'failed'; attempts: number;
  max_attempts: number; available_at: string; lease_until: string | null; owner: string | null;
  priority: number; result?: unknown; last_error: string | null; request_id?: string;
  analysis_origin?: 'initial' | 'manual';
  account?: string;
  created_at: string; updated_at: string };
const iso = () => new Date().toISOString();
const later = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

export function jobParameters(kind: JobKind, target: string, rawLimit?: string) {
  if (!['profile', 'feed', 'post', 'reel', 'comments', 'likes', 'term', 'social', 'analysis', 'metrics'].includes(kind)) throw new BadRequestException('Invalid job kind');
  if (kind === 'profile' || kind === 'social' || kind === 'analysis' || kind === 'metrics') target = validateUsername(target);
  else if (kind === 'term') { if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(target)) throw new BadRequestException('Invalid term ID'); }
  else if (kind !== 'feed') target = validateShortcode(target);
  else target = '';
  const engagement = ['post', 'reel', 'comments', 'likes'].includes(kind);
  const limit = rawLimit === undefined ? (engagement ? 200 : 50) : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > (kind === 'profile' ? 2000 : engagement ? 1000 : 200))
    throw new BadRequestException('Invalid limit');
  return { kind, target, limit, key: kind === 'profile' ? `profile:${target}` : `${kind}:${target}:${limit}` };
}

@Injectable()
export class MongoQueueService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = logger().child({ component: 'queue' });
  private readonly owner = randomUUID();
  private readonly maxAttempts = positiveInteger(process.env.QUEUE_MAX_ATTEMPTS, 5, 'QUEUE_MAX_ATTEMPTS');
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private stopping = false;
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
    private readonly jev: JevService) {}
  private get jobs() { return this.database.collection<Job>('jobs'); }

  private accountLane(account: string, lane: 'collection' | 'analysis' | 'metrics') {
    const key = `${lane}:${validateUsername(account)}`;
    const existing = this.accountLanes.get(key);
    if (existing) return existing;
    const name = `${this.queueName}-account-${account}-${lane}`;
    const queue = new Queue(name, { connection: { ...this.redisConnection,
      maxRetriesPerRequest: 1, enableOfflineQueue: false } });
    const worker = new Worker(name, job => this.processJob(String(job.data.id), lane, account), {
      connection: { ...this.redisConnection, maxRetriesPerRequest: null }, concurrency: 1,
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
    if (['profile', 'metrics', 'social', 'analysis'].includes(kind)) {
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
      await this.enqueueInitialAnalysis(username);
    }
    this.timer = setInterval(() => this.tick(), 5000);
    this.timer.unref();
    this.tick();
  }

  private tick(): void {
    if (this.active || this.stopping) return;
    this.active = this.dispatch().catch(error => this.log.warn({ error: error instanceof Error ? error.message : String(error) },
      'Queue temporarily unavailable; jobs remain persisted'))
      .finally(() => { this.active = undefined; });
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
    preferredAccount?: string) {
    const p = jobParameters(kind, target, rawLimit);
    const account = preferredAccount ?? await this.accountFor(kind, p.target);
    if (kind === 'profile') {
      const existing = await this.jobs.findOne({ kind, target: p.target,
        state: { $in: ['queued', 'running'] } }, { sort: { created_at: 1 } });
      if (existing) {
        if (account && existing.account !== account)
          await this.jobs.updateOne({ _id: existing._id }, { $set: { account } });
        return this.accepted(existing, false);
      }
    }
    const active = await this.jobs.findOne({ dedupe_key: p.key, state: { $in: ['queued', 'running'] } });
    if (active) {
      if (account && active.account !== account && active.state === 'queued' && !preferredAccount)
        await this.jobs.updateOne({ _id: active._id, state: 'queued' }, { $set: { account } });
      if (kind === 'analysis' && analysisOrigin === 'manual' && active.analysis_origin !== 'manual')
        await this.jobs.updateOne({ _id: active._id }, { $set: { analysis_origin: 'manual' } });
      return this.accepted(active, false);
    }
    let priority = kind === 'profile' || kind === 'term' || kind === 'feed' ? 1 : kind === 'social' || kind === 'analysis' ? 2 : 10;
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
    const created = iso();
    const retryPost = ['post', 'reel', 'comments'].includes(kind) ? await this.database.collection<{ _id: string;
      collectionRetryAt?: string }>('posts').findOne({ _id: p.target },
      { projection: { collectionRetryAt: 1 } }) : null;
    const job: Job = { _id: randomUUID(), id: '', kind: p.kind, target: p.target, item_limit: p.limit,
      dedupe_key: p.key, state: 'queued', attempts: 0, max_attempts: this.maxAttempts,
      available_at: retryPost?.collectionRetryAt && retryPost.collectionRetryAt > created
        ? retryPost.collectionRetryAt : created, lease_until: null, owner: null, priority, last_error: null,
      request_id: requestContext.getStore()?.requestId, analysis_origin: kind === 'analysis' ? analysisOrigin : undefined,
      account,
      created_at: created, updated_at: created };
    job.id = job._id;
    try { await this.jobs.insertOne(job); }
    catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const concurrent = await this.jobs.findOne({ dedupe_key: p.key, state: { $in: ['queued', 'running'] } });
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
      { account: name }, { target: name, kind: { $in: ['profile', 'metrics', 'analysis', 'social'] } },
    ] }, { $set: { state: 'completed', result: { status: 'profile_removed' }, updated_at: iso() } });
  }

  private async registeredPlan() {
    const registered = await this.database.collection('registered_profiles').find({ enabled: true },
      { projection: { username: 1 } }).toArray();
    const blocked = new Set<string>();
    const allowed = new Map<string, JobKind>();
    const ownerByTarget = new Map<string, string>();
    const activeAccounts = new Set<string>();
    const paused = new Set<string>();
    for (const row of registered) {
      const username = String(row.username);
      const posts = await this.database.collection('posts').find({ sourceKeys: `profile:${username}` },
        { projection: { shortcode: 1, type: 1, media: 1, coverage: 1, collectionFinalizedAt: 1, publishedSnapshot: 1, isDeleted: 1,
          refreshRequestedAt: 1, collectionFailedAt: 1, collectionRetryAt: 1 } }).toArray();
      for (const post of posts) {
        (post as typeof post & { collectedCommentCount: number }).collectedCommentCount =
          Number((post as any).coverage?.comments?.collected ?? 0);
      }
      for (const post of posts) blocked.add(String(post.shortcode));
      const snapshot = await this.database.collection<{ _id: string; discoveryComplete?: boolean; links?: Profile['links']; discoveryBatch?: Profile['discoveryBatch'] }>('profiles').findOne({ _id: username },
        { projection: { discoveryComplete: 1, links: 1, discoveryBatch: 1 } });
      if (!snapshot?.links?.length) continue;
      const progress = await this.database.collection<{ _id: string; pausedUntil?: string; targetCompleted?: number }>('profile_collection_progress').findOne({ _id: username });
      if (progress?.pausedUntil && progress.pausedUntil > iso()) { paused.add(username); continue; }
      const completed = posts.filter(post => post.collectionFinalizedAt).length;
      const batch = new Set(snapshot.discoveryBatch?.pendingShortcodes ?? []);
      const ordered = [...snapshot.links.filter(link => batch.has(link.shortcode)),
        ...snapshot.links.filter(link => !batch.has(link.shortcode))];
      const next = nextProfilePublication(ordered, posts as any,
        !progress?.targetCompleted || completed < progress.targetCompleted);
      if (next) {
        activeAccounts.add(username);
        if (!allowed.has(next.target)) {
          allowed.set(next.target, next.kind);
          ownerByTarget.set(next.target, username);
        }
      }
    }
    return { blocked, allowed, ownerByTarget, activeAccounts, paused };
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
      if (job && plan.blocked.has(job.target) && plan.allowed.get(job.target) !== job.kind)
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
    // A task delayed by one login can use another available login. Its original login's
    // cooldown remains enforced by Redis; this only releases the task for reassignment.
    if (await this.pauseMs() === 0)
      await this.jobs.updateMany({ state: 'queued', last_error: { $in: ['instagram_rate_limited', 'instagram_logins_unavailable'] },
        available_at: { $gt: at } }, { $set: { available_at: at, updated_at: at, last_error: null } });
    await this.jobs.updateMany({ state: 'running', lease_until: { $lt: at },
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
        this.jobs.find({ ...ready, account: String(username), kind: { $in: ['profile', 'metrics', 'analysis', 'social'] } })
          .sort({ priority: 1, created_at: 1 }).limit(5).toArray(),
        ...(allowedTargets.length ? [this.jobs.find({ ...ready, account: String(username),
          target: { $in: allowedTargets }, kind: { $in: ['post', 'reel', 'comments'] } })
          .sort({ priority: 1, created_at: 1 }).limit(5).toArray()] : []),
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
      const lane = row.kind === 'analysis' ? 'analysis' : row.kind === 'metrics' ? 'metrics' : 'collection';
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
    if (await this.pauseMs() === 0) await this.enqueueDiscovered(plan.blocked);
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

  async processJob(id: string, lane: 'collection' | 'analysis' | 'metrics' = 'collection',
    laneAccount?: string): Promise<void> {
    const pending = await this.jobs.findOne({ _id: id }, { projection: { kind: 1, target: 1, account: 1 } });
    if (laneAccount && pending?.account !== laneAccount) return;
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
    const started = Date.now();
    const log = this.log.child({ jobId: job.id, kind: job.kind, target: job.target,
      account: account ?? 'default', requestId: job.request_id, attempt: job.attempts });
    log.info({ event: 'job_started' }, 'job_started');
    const heartbeat = setInterval(() => {
      void this.jobs.updateOne({ _id: job.id, owner: this.owner, state: 'running' },
        { $set: { lease_until: later(90) } }).catch(() => undefined);
    }, 15_000);
    heartbeat.unref();
    try {
      let result: unknown;
      const collect = <Result>(operation: () => Promise<Result>) =>
        this.instagram.runForAccount(account, operation, lane === 'metrics' ? 'metrics' : 'collection');
      switch (job.kind) {
        case 'profile': {
          result = await collect(() => this.instagram.profile(job.target, String(job.item_limit)));
          const registered = await this.database.collection<Document & { _id: string }>('registered_profiles')
            .findOne({ _id: `instagram:${job.target}`, enabled: true });
          if (registered) await this.enqueueInitialAnalysis(job.target);
          if (registered && (!(result as Profile).discoveryComplete || (result as Profile).discoveryBatch?.pendingShortcodes.length)) {
            await this.prioritizeRegisteredPosts(job.target);
            await this.jobs.updateOne({ _id: job.id, owner: this.owner, state: 'running' }, {
              $set: { state: 'queued', result, owner: null, lease_until: null,
                available_at: later(60), updated_at: iso() }, $inc: { attempts: -1 },
            });
            log.info({ event: 'profile_discovery_continues', discovered: (result as Profile).discoveredCount,
              expected: (result as Profile).counts?.posts, durationMs: Date.now() - started,
              retryInSeconds: 60 }, 'profile_discovery_continues');
            return;
          }
          await this.prioritizeRegisteredPosts(job.target);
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
          await this.enqueue('comments', job.target, String(job.item_limit));
        }
      }
      const outcome = result as { partial?: boolean; status?: string; comments?: { partial?: boolean };
        likes?: { partial?: boolean }; followers?: { status?: string }; following?: { status?: string } };
      const partial = !!(outcome?.partial || outcome?.comments?.partial || outcome?.likes?.partial ||
        outcome?.status === 'unavailable' || outcome?.followers?.status !== undefined && outcome.followers.status !== 'complete' ||
        outcome?.following?.status !== undefined && outcome.following.status !== 'complete');
      log.info({ event: 'job_completed', durationMs: Date.now() - started, partial }, 'job_completed');
    } catch (error) {
      const body = error instanceof HttpException ? error.getResponse() : null;
      const authentication = body && typeof body === 'object' && 'code' in body &&
        ['instagram_challenge_required', 'instagram_authentication_failed'].includes(String(body.code));
      const permanent = error instanceof HttpException && [400, 404].includes(error.getStatus());
      const reason = authentication && 'reason' in body ? String(body.reason) : permanent ? 'instagram_content_unavailable' : 'collection_failed';
      const failed = !authentication && (permanent || job.attempts >= job.max_attempts);
      const responseRetryAt = body && typeof body === 'object' && 'nextRetryAt' in body &&
        typeof body.nextRetryAt === 'string' ? Date.parse(body.nextRetryAt) : NaN;
      const responsePause = Number.isFinite(responseRetryAt) ? Math.max(0, responseRetryAt - Date.now()) : 0;
      const seconds = Math.max(Math.min(60 * 2 ** Math.max(0, job.attempts - 1), 3600),
        Math.ceil(Math.max(responsePause, await this.pauseMs(account)) / 1000));
      await this.jobs.updateOne({ _id: job.id, owner: this.owner, state: 'running' }, {
        $set: { state: failed ? 'failed' : 'queued', last_error: reason, owner: null, lease_until: null,
          available_at: later(seconds), updated_at: iso() },
        ...(authentication ? { $inc: { attempts: -1 } } : {}),
      });
      if (failed && ['post', 'reel', 'comments'].includes(job.kind))
        await this.database.collection<{ _id: string }>('posts').updateOne({ _id: job.target },
          { $set: { collectionFailedAt: iso(), collectionRetryAt: later(Math.max(300, seconds)) } });
      const worker = account ? this.accountLanes.get(`${lane}:${account}`)?.worker :
        lane === 'metrics' ? this.metricsWorker : this.worker;
      if (authentication && worker && lane !== 'analysis') await worker.rateLimit(seconds * 1000);
      log[failed ? 'error' : 'warn']({ event: failed ? 'job_failed' : 'job_retry_scheduled',
        reason, durationMs: Date.now() - started, retryInSeconds: failed ? null : seconds }, 'job_finished_with_error');
    } finally { clearInterval(heartbeat); if (!this.stopping) this.tick(); }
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
