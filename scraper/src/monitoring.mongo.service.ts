import { BadRequestException, ConflictException, Injectable, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Document } from 'mongodb';
import { MongoDatabaseService } from './database.mongo.service';
import { MonitoringReadService } from './monitoring-read.service';
import { MongoQueueService } from './queue.mongo.service';
import { positiveInteger, validateUsername } from './config';
import { normalizeTerm } from './normalize-term';
import { monitoringInput } from './monitoring-input';
import { profileRegistration } from './profile-registration';
import { dedicatedMetricFilter, metricCollectionDue, nextMetricAt } from './profile-metrics';
import { logger } from './logging';
import { ScrapingEventsService } from './scraping-events.service';

type Monitor = Document & { _id: string; id: string; kind: 'profile' | 'term' | 'feed'; enabled: boolean;
  username?: string; term?: string; normalized_term?: string; search_type?: string;
  observeFollowers?: boolean;
  interval_seconds: number; item_limit: number; next_run_at: string; updated_at: string;
  matched_posts?: number; url?: string };
const iso = () => new Date().toISOString();
const next = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
const scheduleEventId = (slot: string, stage: string) => {
  const hash = createHash('sha256').update(`${slot}:${stage}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}` as const;
};

@Injectable()
export class MongoMonitoringService extends MonitoringReadService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private readonly schedulingOwner = randomUUID();
  private readonly log = logger().child({ component: 'monitoring' });
  constructor(database: MongoDatabaseService, private readonly queue: MongoQueueService,
    private readonly events: ScrapingEventsService) { super(database); }

  async onApplicationBootstrap() {
    if (process.env.COLLECTION_ENABLED === 'false') return;
    const registered = await this.registrations.find({ enabled: true }).lean();
    for (const profile of registered) {
      const latest = await this.database.models.metrics.findOne(dedicatedMetricFilter(String(profile.username)))
        .sort({ capturedAt: -1 }).lean();
      const dueAt = nextMetricAt(latest?.capturedAt);
      if (profile.next_run_at > dueAt)
        await this.registrations.updateOne({ _id: profile._id, next_run_at: profile.next_run_at },
          { $set: { next_run_at: dueAt } });
    }
    this.timer = setInterval(() => this.tick(), 5000);
    this.timer.unref();
    this.tick();
  }
  async onModuleDestroy() { if (this.timer) clearInterval(this.timer); await this.active; }
  private tick() {
    if (this.active) return;
    this.active = this.schedule().catch(() => this.log.warn({ event: 'monitoring_deferred' }, 'monitoring_deferred'))
      .finally(() => { this.active = undefined; });
  }

  async schedule() {
    const interval = positiveInteger(process.env.POLL_INTERVAL_SECONDS, 3600, 'POLL_INTERVAL_SECONDS');
    const profileLimit = Math.min(2000, positiveInteger(process.env.PROFILE_DISCOVERY_LIMIT, 2000, 'PROFILE_DISCOVERY_LIMIT'));
    const registered = await this.registrations.find({ enabled: true, next_run_at: { $lte: iso() } })
      .sort({ next_run_at: 1 }).limit(100).lean();
    for (const profile of registered) {
      const username = String(profile.username);
      const metadata = await this.database.collection('profiles').findOne({ _id: username } as any,
        { projection: { profileMappedAt: 1 } });
      // InitialProfileService reads new registrations directly, without creating a job.
      if (!metadata?.profileMappedAt) continue;
      const latestMetric = await this.database.models.metrics.findOne(dedicatedMetricFilter(username))
        .sort({ capturedAt: -1 }).lean();
      const due = metricCollectionDue(latestMetric?.capturedAt);
      const at = iso();
      const generation = (profile as Document).initial_message_id;
      const claim = await this.registrations.updateOne({ _id: profile._id, enabled: true,
        next_run_at: profile.next_run_at, initial_message_id: generation ?? { $exists: false },
        $or: [{ scheduling_lease_until: { $exists: false } }, { scheduling_lease_until: { $lte: at } }],
      }, { $set: { scheduling_owner: this.schedulingOwner, scheduling_lease_until: next(90) } });
      if (!claim.modifiedCount) continue;
      const ageMs = latestMetric?.capturedAt ? Date.now() - Date.parse(latestMetric.capturedAt) : null;
      if (ageMs === null || ageMs > 2 * 3600_000)
        this.log.warn({ event: 'profile_metrics_stale', username, lastCapturedAt: latestMetric?.capturedAt ?? null,
          ageSeconds: ageMs === null ? null : Math.floor(ageMs / 1000) }, 'profile_metrics_stale');
      const claimFilter = { _id: profile._id, scheduling_owner: this.schedulingOwner,
        next_run_at: profile.next_run_at, initial_message_id: generation ?? { $exists: false } };
      // Reuse IDs after a crash between emissions: the outbox and jobs are idempotent.
      const slot = `schedule:${username}:${generation ?? 'legacy'}:${profile.next_run_at}`;
      try {
        if (due) await this.events.emit({ type: 'metrics.requested', username, limit: 50 }, scheduleEventId(slot, 'metrics'));
        // A completed discovery is only a checkpoint. New publications can appear later.
        await this.events.emit({ type: 'profile.refresh_requested', username, limit: profileLimit }, scheduleEventId(slot, 'discovery'));
        await this.registrations.updateOne({ ...claimFilter, enabled: true },
          { $set: { next_run_at: due ? next(3600) : nextMetricAt(latestMetric?.capturedAt) },
            $unset: { scheduling_owner: '', scheduling_lease_until: '' } });
      } catch (error) {
        await this.registrations.updateOne(claimFilter,
          { $unset: { scheduling_owner: '', scheduling_lease_until: '' } });
        throw error;
      }
    }
    for (const username of (process.env.MONITOR_PROFILES || '').split(',').map(x => x.trim()).filter(Boolean))
      await this.storeAccount(validateUsername(username), true, Math.max(60, interval), 50, false);
    const existing = await this.monitors.findOne({ _id: 'feed' });
    if (!existing) await this.monitors.insertOne({ _id: 'feed', id: 'feed', kind: 'feed',
      enabled: process.env.MONITOR_FEED !== 'false', interval_seconds: Math.max(60, interval),
      item_limit: 50, next_run_at: iso(), updated_at: iso() });
    const due = await this.monitors.find({ enabled: true, next_run_at: { $lte: iso() } })
      .sort({ next_run_at: 1 }).limit(100).toArray();
    for (const monitor of due) {
      if (monitor.kind === 'profile' && monitor.username) {
        const registered = await this.registrations.findOne({ _id: `instagram:${monitor.username}` }).lean();
        const shared = Boolean((registered as Document | null)?.subscription_managed);
        if (shared && !registered?.enabled) continue;
        const metadata = registered?.enabled ? await this.database.collection('profiles')
          .findOne({ _id: monitor.username } as any, { projection: { profileMappedAt: 1 } }) : null;
        if (registered?.enabled && !metadata?.profileMappedAt) continue;
        // Shared registrations own discovery and metrics above. Their monitor is
        // retained for API reads and optional relationship observation only.
        if (!shared) await this.queue.enqueue('profile', monitor.username, String(monitor.item_limit));
        if (monitor.observeFollowers) {
          const snapshots = await this.database.collection('social_snapshots').find({ profile: monitor.username },
            { projection: { capturedAt: 1 } }).toArray();
          if (snapshots.length < 2 || snapshots.some(s => Date.now() - Date.parse(String(s.capturedAt)) >= 24 * 3600_000))
            await this.queue.enqueue('social', monitor.username);
        }
      }
      else if (monitor.kind === 'term')
        await this.queue.enqueue('term', monitor.id, String(monitor.item_limit));
      else if (monitor.kind === 'feed')
        await this.queue.enqueue('feed', '', String(monitor.item_limit));
      await this.monitors.updateOne({ _id: monitor._id, next_run_at: monitor.next_run_at },
        { $set: { next_run_at: next(monitor.interval_seconds), updated_at: iso() } });
    }
  }

  async removeRegisteredProfile(username: string) {
    const name = validateUsername(username);
    await this.requireUnmanagedProfile(name);
    const removed = await this.registrations.updateOne({ _id: `instagram:${name}`, subscription_managed: { $ne: true } },
      { $set: { enabled: false, updated_at: iso() } });
    if (!removed.matchedCount) {
      await this.requireUnmanagedProfile(name);
      throw new NotFoundException('Registered profile not found');
    }
    await this.monitors.updateOne({ _id: `profile:${name}` },
      { $set: { enabled: false, updated_at: iso() } });
    await this.queue.cancelProfileJobs(name);
    return { removed: true, username: name };
  }
  async registerProfile(raw: unknown) {
    const value = profileRegistration(raw);
    await this.requireUnmanagedProfile(value.username);
    const id = `instagram:${value.username}`;
    const at = iso();
    try {
      await this.registrations.updateOne({ _id: id, subscription_managed: { $ne: true } }, {
        $set: { ...value, updated_at: at },
        $unset: { limit: '' },
        $setOnInsert: { created_at: at, next_run_at: at },
      }, { upsert: true });
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        throw new ConflictException('Profile registration changed; manage it through its workspace subscriptions');
      throw error;
    }
    if (value.enabled) {
      // A lightweight first reading must not wait for publication discovery.
      await this.queue.prioritizeRegisteredPosts(value.username);
      const snapshot = await this.database.models.profiles.findOne({ _id: value.username },
        { fetchedAt: 1, isPrivate: 1, isVerified: 1, counts: 1 }).lean();
      if (snapshot) await this.queue.enqueue('metrics', value.username);
      await this.queue.enqueueInitialAnalysis(value.username);
    }
    return this.registrations.findOne({ _id: id }).lean();
  }
  private async requireUnmanagedProfile(username: string) {
    const profile = await this.registrations.findOne({ _id: `instagram:${username}` }).lean();
    if ((profile as Document | null)?.subscription_managed)
      throw new ConflictException('Manage this shared profile through its workspace subscriptions');
  }
  private async storeAccount(username: string, enabled: boolean, interval: number, limit: number,
    update = true, observeFollowers?: boolean) {
    const id = `profile:${username}`;
    const before = await this.monitors.findOne({ _id: id });
    if (before && !update) return before;
    const at = iso();
    await this.monitors.updateOne({ _id: id }, {
      $set: { kind: 'profile', username, enabled, observeFollowers: observeFollowers ?? before?.observeFollowers ?? false,
        interval_seconds: interval,
        item_limit: limit, next_run_at: at, updated_at: at,
        url: `https://www.instagram.com/${username}/` },
      $setOnInsert: { id: randomUUID(), created_at: at },
    }, { upsert: true });
    return this.monitors.findOne({ _id: id });
  }
  async saveAccount(raw: unknown) {
    const v = monitoringInput(raw);
    if (!v.username) throw new BadRequestException('username required');
    const saved = await this.storeAccount(v.username, v.enabled, v.interval, v.limit, true, v.observeFollowers);
    this.log.info({ event: 'account_monitor_saved', monitorId: saved?.id }, 'account_monitor_saved');
    return saved;
  }
  async disableAccount(id: string) {
    this.validateId(id);
    const saved = await this.monitors.findOneAndUpdate({ id, kind: 'profile' },
      { $set: { enabled: false, updated_at: iso() } }, { returnDocument: 'after' });
    if (!saved) throw new NotFoundException('Monitor not found');
    return saved;
  }

  async saveTerm(raw: unknown) {
    const v = monitoringInput(raw, true);
    const key = `term:${v.normalized}`;
    const url = v.kind === 'hashtag'
      ? `https://www.instagram.com/explore/tags/${encodeURIComponent(v.term!.slice(1))}/`
      : `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(v.term!)}`;
    const at = iso();
    await this.monitors.updateOne({ _id: key }, {
      $set: { kind: 'term', term: v.term, normalized_term: v.normalized, enabled: v.enabled,
        interval_seconds: v.interval, item_limit: v.limit,
        scope: v.kind === 'hashtag' ? 'hashtag_and_captions' : 'keyword_search_and_captions',
        url, search_type: v.kind, next_run_at: at, updated_at: at },
      $setOnInsert: { id: randomUUID(), matched_posts: 0, created_at: at },
    }, { upsert: true });
    const saved = await this.monitors.findOne({ _id: key });
    if (!saved) throw new Error('Term monitor was not persisted');
    if (v.enabled) await this.backfillTerm(saved);
    this.log.info({ event: 'term_monitor_saved', monitorId: saved.id }, 'term_monitor_saved');
    return saved;
  }
  private async backfillTerm(term: Monitor) {
    // Term creation is rare; stream bounded batches rather than creating a costly caption index.
    const cursor = this.posts.find({ 'media.caption': { $type: 'string' } },
      { projection: { shortcode: 1, media: 1, termMatches: 1 } }).batchSize(100);
    for await (const post of cursor) {
      const hit = term.search_type === 'hashtag'
        ? (post.media as { hashtags?: string[] })?.hashtags?.includes(String(term.normalized_term).slice(1))
        : normalizeTerm(post.media?.caption ?? '').includes(String(term.normalized_term));
      if (!hit || post.termMatches?.some(m => m.id === term.id)) continue;
      const match = { id: term.id, matchedText: post.media?.caption ?? '', firstSeen: iso(), lastSeen: iso() };
      const changed = await this.posts.updateOne({ _id: post._id, 'termMatches.id': { $ne: term.id } },
        [{ $set: { termMatches: { $concatArrays: [{ $ifNull: ['$termMatches', []] }, [match]] } } }]);
      if (changed.modifiedCount) {
        await this.monitors.updateOne({ _id: term._id }, { $inc: { matched_posts: 1 } });
        await this.database.collection('comments').updateMany({ shortcode: post.shortcode },
          { $addToSet: { sourceKeys: `term:${term.id}` } });
      }
    }
  }
  async disableTerm(id: string) {
    this.validateId(id);
    const saved = await this.monitors.findOneAndUpdate({ id, kind: 'term' },
      { $set: { enabled: false, updated_at: iso() } }, { returnDocument: 'after' });
    if (!saved) throw new NotFoundException('Monitor not found');
    return saved;
  }
  async saveHashtag(raw: unknown) {
    const data = raw as Record<string, unknown>;
    return this.saveTerm({ ...data, term: data?.hashtag ?? data?.term, kind: 'hashtag' });
  }

  async refreshRelationships(id: string) {
    this.validateId(id);
    const monitor = await this.monitors.findOne({ id, kind: 'profile', enabled: true, observeFollowers: true });
    if (!monitor?.username) throw new NotFoundException('Enabled profile monitor not found');
    return this.queue.enqueue('social', monitor.username);
  }
  async saveFeed(raw: unknown) {
    const v = monitoringInput(raw);
    const at = iso();
    await this.monitors.updateOne({ _id: 'feed' }, { $set: { kind: 'feed', enabled: v.enabled,
      interval_seconds: v.interval, item_limit: v.limit, next_run_at: at, updated_at: at },
    $setOnInsert: { id: 'feed', created_at: at } }, { upsert: true });
    return this.monitors.findOne({ _id: 'feed' });
  }
}
