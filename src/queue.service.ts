import { BadRequestException, HttpException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnApplicationBootstrap } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { DatabaseService } from './database.service';
import { InstagramService } from './instagram.service';
import { positiveInteger, validateShortcode, validateUsername } from './config';
import { logger, requestContext } from './logging';

export type JobKind = 'profile' | 'feed' | 'post' | 'reel' | 'comments' | 'likes' | 'term';
type Job = { id: string; kind: JobKind; target: string; item_limit: number; state: string; attempts: number; max_attempts: number; request_id?: string };

export function jobParameters(kind: JobKind, target: string, rawLimit?: string) {
  if (!['profile', 'feed', 'post', 'reel', 'comments', 'likes','term'].includes(kind)) throw new BadRequestException('Invalid job kind');
  if (kind === 'profile') target = validateUsername(target);
  else if(kind==='term') { if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(target))throw new BadRequestException('Invalid term ID'); }
  else if (kind !== 'feed') target = validateShortcode(target);
  else target = '';
  const engagement = ['post','reel','comments','likes'].includes(kind);
  const limit = rawLimit === undefined ? (engagement ? 200 : 50) : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > (engagement ? 1000 : 200)) throw new BadRequestException('Invalid limit');
  return { kind, target, limit, key: `${kind}:${target}:${limit}` };
}

@Injectable()
export class QueueService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = logger().child({component:'queue'});
  private readonly owner = randomUUID();
  private readonly maxAttempts = positiveInteger(process.env.QUEUE_MAX_ATTEMPTS, 5, 'QUEUE_MAX_ATTEMPTS');
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private stopping = false;
  private queue?: Queue;
  private worker?: Worker;

  constructor(private readonly database: DatabaseService, private readonly instagram: InstagramService) {}

  onApplicationBootstrap(): void {
    // DatabaseService finishes its schema initialization before workers start.
    const connection = {
      host: process.env.REDIS_HOST || '127.0.0.1',
      port: positiveInteger(process.env.REDIS_PORT, 6379, 'REDIS_PORT'),
    };
    const name = process.env.QUEUE_NAME || 'instagram-collection';
    this.queue = new Queue(name, { connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false } });
    this.queue.on('error', () => this.logger.warn('Redis unavailable; requests remain in PostgreSQL'));
    this.worker = new Worker(name, (job) => this.processJob(String(job.data.id)), {
      connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 1,
      limiter: { max: 1, duration: positiveInteger(process.env.COLLECTION_JOB_INTERVAL_MS, 60000, 'COLLECTION_JOB_INTERVAL_MS') },
      lockDuration: 120_000, maxStalledCount: 2,
    });
    this.worker.on('error', () => this.logger.warn('Redis worker reconnecting'));
    this.worker.on('failed', () => this.logger.warn('Worker interrupted; PostgreSQL outbox will resubmit'));
    this.timer = setInterval(() => this.tick(), 5000);
    this.timer.unref();
    this.tick();
  }

  private tick(): void {
    if (this.active || this.stopping || this.pauseMs() > 0) return;
    this.active = this.dispatch().catch(() => this.logger.warn('Queue temporarily unavailable; jobs remain persisted'))
      .finally(() => { this.active = undefined; });
  }

  private pauseMs(): number {
    const session = this.instagram.sessionStatus();
    if (session.state === 'blocked') return 60_000;
    return session.nextRetryAt ? Math.max(0, Date.parse(session.nextRetryAt) - Date.now()) : 0;
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.active;
    await this.worker?.close();
    await this.queue?.close();
  }

  async enqueue(kind: JobKind, target = '', rawLimit?: string) {
    const p = jobParameters(kind, target, rawLimit);
    const result = await this.database.query(`INSERT INTO collection_jobs(id,kind,target,item_limit,dedupe_key,max_attempts,request_id)
      VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(dedupe_key) WHERE state IN ('queued','running') DO UPDATE SET dedupe_key=EXCLUDED.dedupe_key
      RETURNING id,state,created_at`, [randomUUID(), p.kind, p.target, p.limit, p.key, this.maxAttempts,requestContext.getStore()?.requestId]);
    const job = result.rows[0];
    this.logger.info({event:'job_accepted',jobId:job.id,kind:p.kind,state:job.state},'job_accepted');
    return { id: job.id, state: job.state, statusUrl: `/jobs/${job.id}`, createdAt: job.created_at };
  }

  private validateId(id: string): void {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) throw new BadRequestException('Invalid job ID');
  }

  async get(id: string) {
    this.validateId(id);
    const result = await this.database.query(`SELECT id,kind,target,item_limit,state,attempts,max_attempts,
      available_at,result,last_error,created_at,updated_at FROM collection_jobs WHERE id=$1`, [id]);
    if (!result.rowCount) throw new NotFoundException('Job not found');
    return result.rows[0];
  }

  async list() {
    return (await this.database.query(`SELECT id,kind,target,state,attempts,last_error,created_at,updated_at
      FROM collection_jobs ORDER BY created_at DESC LIMIT 100`)).rows;
  }

  async retry(id: string) {
    this.validateId(id);
    const job = await this.get(id);
    if (job.state !== 'failed') throw new BadRequestException('Only failed jobs can be retried');
    // Create a new durable request; keep the failed record for inspection.
    return this.enqueue(job.kind, job.target, String(job.item_limit));
  }

  async dispatch(): Promise<void> {
    if (!this.queue) return;
    await this.enqueueDiscovered();
    // A crash may leave a lease behind. Expired jobs are reclaimed, bounded by max_attempts.
    await this.database.query(`UPDATE collection_jobs SET state='failed',last_error='worker_interrupted',
      owner=NULL,lease_until=NULL,updated_at=now()
      WHERE state='running' AND lease_until < now() AND attempts >= max_attempts`);
    const pending = await this.database.query(`SELECT id,CASE WHEN kind IN ('profile','term') THEN 1
      WHEN EXISTS(SELECT 1 FROM post_sources s WHERE s.shortcode=collection_jobs.target AND (s.monitor_account_id IS NOT NULL OR s.term_id IS NOT NULL))
        OR EXISTS(SELECT 1 FROM term_posts p WHERE p.shortcode=collection_jobs.target) THEN 2
      WHEN kind='feed' THEN 3 ELSE 10 END AS priority FROM collection_jobs WHERE attempts < max_attempts AND
      ((state='queued' AND available_at<=now()) OR (state='running' AND lease_until<now()))
      ORDER BY priority,created_at LIMIT 100`);
    // PostgreSQL is the durable outbox: even a lost Redis volume cannot lose an accepted request.
    for (const row of pending.rows) {
      const existing = await this.queue.getJob(row.id);
      if (existing) {
        const state = await existing.getState();
        if((state==='waiting'||state==='prioritized')&&existing.priority!==row.priority)await existing.changePriority({priority:row.priority});
        if (state !== 'completed' && state !== 'failed') continue;
        await existing.remove();
      }
      await this.queue.add('collect', { id: row.id }, {
        jobId: row.id, priority:row.priority, attempts: 1, removeOnComplete: { count: 1000 }, removeOnFail: { count: 1000 },
      });
    }
  }

  private async enqueueDiscovered(): Promise<void> {
    const posts = await this.database.query(`WITH discovered AS (
      SELECT p.shortcode,p.type,max(s.last_seen) AS seen FROM captured_posts p JOIN post_sources s USING(shortcode)
      WHERE s.source='feed' OR EXISTS (SELECT 1 FROM monitored_accounts a WHERE a.enabled AND s.source='profile:'||a.username)
      OR EXISTS (SELECT 1 FROM monitored_terms t WHERE t.enabled AND s.source='term:'||t.id::text)
      GROUP BY p.shortcode,p.type)
      SELECT d.* FROM discovered d JOIN captured_posts p USING(shortcode) WHERE p.geographic_status<>'excluded' AND NOT EXISTS (SELECT 1 FROM collection_jobs j WHERE j.kind IN ('post','reel')
        AND j.target=d.shortcode AND (j.state IN ('queued','running') OR j.updated_at>=d.seen)) ORDER BY d.seen LIMIT 100`);
    const limit=Math.min(1000,positiveInteger(process.env.MONITOR_ENGAGEMENT_LIMIT,1000,'MONITOR_ENGAGEMENT_LIMIT'));
    for (const post of posts.rows) await this.enqueue(post.type,post.shortcode,String(limit));
  }

  async processJob(id: string): Promise<void> {
    const pause = this.pauseMs();
    if (pause > 0) {
      // Keep the Redis job waiting without claiming it or spending a DB attempt.
      if (this.worker) { await this.worker.rateLimit(pause); throw Worker.RateLimitError(); }
      return;
    }
    const claimed = await this.database.query(`UPDATE collection_jobs SET state='running',attempts=attempts+1,owner=$2,
      lease_until=now()+interval '90 seconds',updated_at=now() WHERE id=$1 AND attempts<max_attempts AND
      ((state='queued' AND available_at<=now()) OR (state='running' AND lease_until<now())) RETURNING *`, [id, this.owner]);
    const job = claimed.rows[0] as Job | undefined;
    if (!job) return;
    const started=Date.now();
    const log=this.logger.child({jobId:job.id,kind:job.kind,requestId:job.request_id,attempt:job.attempts});
    log.info({event:'job_started'},'job_started');
    const heartbeat = setInterval(() => {
      void this.database.query(`UPDATE collection_jobs SET lease_until=now()+interval '90 seconds'
        WHERE id=$1 AND owner=$2 AND state='running'`, [job.id, this.owner]).catch(() => undefined);
    }, 15_000);
    heartbeat.unref();
    try {
      let result: unknown;
      switch (job.kind) {
        case 'profile': result = await this.instagram.profile(job.target, String(job.item_limit)); break;
        case 'feed': result = await this.instagram.feed(String(job.item_limit)); break;
        case 'post': result = await this.instagram.analyze(job.target, 'post',String(job.item_limit)); break;
        case 'reel': result = await this.instagram.analyze(job.target, 'reel',String(job.item_limit)); break;
        case 'comments': result = await this.instagram.comments(job.target, String(job.item_limit)); break;
        case 'likes': result = await this.instagram.likes(job.target,String(job.item_limit)); break;
        case 'term': result = await this.instagram.searchTerm(job.target,String(job.item_limit)); break;
      }
      // Data upserts have completed before acknowledging the job. Replays are idempotent.
      await this.database.query(`UPDATE collection_jobs SET state='completed',result=$3,last_error=NULL,
        owner=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND owner=$2 AND state='running'`,
      [job.id, this.owner, JSON.stringify(result)]);
      const outcome=result as {partial?:boolean;status?:string;comments?:{partial?:boolean};likes?:{partial?:boolean}};
      const partial=!!(outcome?.partial||outcome?.comments?.partial||outcome?.likes?.partial||outcome?.status==='unavailable');
      log.info({event:'job_completed',durationMs:Date.now()-started,partial},'job_completed');
    } catch (error) {
      const body = error instanceof HttpException ? error.getResponse() : null;
      const authentication = body && typeof body === 'object' && 'code' in body &&
        ['instagram_challenge_required', 'instagram_authentication_failed'].includes(String(body.code));
      const permanent = error instanceof HttpException && [400, 404].includes(error.getStatus());
      const reason = authentication && 'reason' in body ? String(body.reason) : permanent ? 'instagram_content_unavailable' : 'collection_failed';
      const failed = !authentication && (permanent || job.attempts >= job.max_attempts);
      const seconds = Math.max(Math.min(60 * 2 ** Math.max(0, job.attempts - 1), 3600), Math.ceil(this.pauseMs() / 1000));
      await this.database.query(`UPDATE collection_jobs SET state=$3,last_error=$4,owner=NULL,lease_until=NULL,
        attempts=attempts-$5,available_at=now()+($6 * interval '1 second'),updated_at=now()
        WHERE id=$1 AND owner=$2 AND state='running'`,
      [job.id, this.owner, failed ? 'failed' : 'queued', reason, authentication ? 1 : 0, seconds]);
      if (authentication && this.worker) await this.worker.rateLimit(seconds * 1000);
      log[failed?'error':'warn']({event:failed?'job_failed':'job_retry_scheduled',reason,durationMs:Date.now()-started,retryInSeconds:failed?null:seconds},'job_finished_with_error');
    } finally { clearInterval(heartbeat); }
  }
}
