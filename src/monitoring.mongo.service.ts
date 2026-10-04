import { BadRequestException, Injectable, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Document } from 'mongodb';
import { MongoDatabaseService } from './database.mongo.service';
import { MongoQueueService } from './queue.mongo.service';
import { positiveInteger, validateUsername } from './config';
import { normalizeTerm } from './normalize-term';
import { monitoringInput } from './monitoring-input';
import { profileRegistration } from './profile-registration';
import { dedicatedMetricFilter, visibleMetricFilter, metricCollectionDue, nextMetricAt } from './profile-metrics';
import { publicationVisible } from './publication-readiness';
import { logger } from './logging';

type Monitor = Document & { _id: string; id: string; kind: 'profile' | 'term' | 'feed'; enabled: boolean;
  username?: string; term?: string; normalized_term?: string; search_type?: string;
  observeFollowers?: boolean;
  interval_seconds: number; item_limit: number; next_run_at: string; updated_at: string;
  matched_posts?: number; url?: string };
type Post = Document & { _id: string; shortcode: string; type: 'post' | 'reel'; url: string;
  lastSeen: string; firstSeen: string; sourceKeys: string[]; sources?: Array<{ key: string; firstSeen: string; lastSeen: string }>;
  geographicStatus: string; countryCode: string | null; media?: { caption?: string; metrics?: unknown; owner?: { instagramId?: string } };
  preview?: { imageUrl?: string | null; caption?: string | null; publishedAt?: string | null; metrics?: unknown };
  termMatches?: Array<{ id: string; matchedText: string; firstSeen: string; lastSeen: string }> };
type CommentRow = Document & { _id: string; shortcode: string; sourceKeys: string[]; createdAt?: string;
  geographicStatus?: string; countryCode?: string; author?: { username?: string; instagramId?: string; fullName?: string;
    url?: string; isVerified?: boolean }; username: string; profileUrl?: string; url?: string };
const iso = () => new Date().toISOString();
const next = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

@Injectable()
export class MongoMonitoringService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private readonly log = logger().child({ component: 'monitoring' });
  constructor(private readonly database: MongoDatabaseService, private readonly queue: MongoQueueService) {}
  private get monitors() { return this.database.collection<Monitor>('monitors'); }
  private get registrations() { return this.database.models.registrations; }
  private get posts() { return this.database.collection<Post>('posts'); }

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
      const latestMetric = await this.database.models.metrics.findOne(dedicatedMetricFilter(username))
        .sort({ capturedAt: -1 }).lean();
      const due = metricCollectionDue(latestMetric?.capturedAt);
      const ageMs = latestMetric?.capturedAt ? Date.now() - Date.parse(latestMetric.capturedAt) : null;
      if (ageMs === null || ageMs > 2 * 3600_000)
        this.log.warn({ event: 'profile_metrics_stale', username, lastCapturedAt: latestMetric?.capturedAt ?? null,
          ageSeconds: ageMs === null ? null : Math.floor(ageMs / 1000) }, 'profile_metrics_stale');
      if (due)
        await this.queue.enqueue('metrics', username);
      const snapshot = await this.database.collection<{ _id: string; discoveryComplete?: boolean }>('profiles').findOne({ _id: username },
        { projection: { discoveryComplete: 1 } });
      if (!snapshot?.discoveryComplete)
        await this.queue.enqueue('profile', username, String(profileLimit));
      await this.registrations.updateOne({ _id: profile._id, next_run_at: profile.next_run_at },
        { $set: { next_run_at: due ? next(3600) : nextMetricAt(latestMetric?.capturedAt) } });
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
        await this.queue.enqueue('profile', monitor.username, String(monitor.item_limit));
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

  async accounts() { return this.monitors.find({ kind: 'profile' }).sort({ username: 1 }).toArray(); }
  async registeredProfiles() {
    const registrations = await this.registrations.find().sort({ username: 1 }).lean();
    const [snapshots, latestMetrics, accounts, postMetrics] = registrations.length ? await Promise.all([this.database.models.profiles.find({
      _id: { $in: registrations.map(profile => profile.username) },
    }, { username: 1, fullName: 1, imageUrl: 1, category: 1, isVerified: 1, isPrivate: 1,
      counts: 1, fetchedAt: 1 }).lean(),
    Promise.all(registrations.map(profile => this.database.models.metrics.findOne(visibleMetricFilter(profile.username))
      .sort({ capturedAt: -1 }).lean())),
    this.database.collection<Document & { _id: string }>('accounts').find({ _id: { $in: registrations.map(profile => `username:${profile.username}`) } },
      { projection: { username: 1, fullName: 1, profilePictureUrl: 1, isPrivate: 1, isVerified: 1 } }).toArray(),
    Promise.all(registrations.map(profile => this.database.models.metrics.findOne({
      ...visibleMetricFilter(profile.username), posts: { $gte: 0 },
    }).sort({ capturedAt: -1 }).lean())),
    ]) : [[], [], [], []];
    const byUsername = new Map(snapshots.map(snapshot => [snapshot.username, snapshot]));
    const accountsByUsername = new Map(accounts.map(account => [account.username, account]));
    return registrations.map((profile, index) => {
      const snapshot = byUsername.get(profile.username);
      const metric = latestMetrics[index];
      const account = accountsByUsername.get(profile.username);
      const current = metric && (!snapshot?.fetchedAt || metric.capturedAt >= snapshot.fetchedAt) ? metric : null;
      return { ...profile, snapshot: snapshot ? { ...snapshot,
        fullName: snapshot.fullName ?? account?.fullName ?? null,
        imageUrl: snapshot.imageUrl ?? account?.profilePictureUrl ?? null,
        isPrivate: snapshot.isPrivate ?? account?.isPrivate ?? null,
        isVerified: snapshot.isVerified ?? account?.isVerified ?? null,
        counts: {
        followers: current?.followers ?? snapshot.counts?.followers ?? metric?.followers ?? null,
        following: current?.following ?? snapshot.counts?.following ?? metric?.following ?? null,
        posts: current?.posts ?? snapshot.counts?.posts ?? metric?.posts ?? postMetrics[index]?.posts ?? null,
      } } : metric ? { username: profile.username, fetchedAt: metric.capturedAt,
        fullName: account?.fullName ?? null, imageUrl: account?.profilePictureUrl ?? null,
        isPrivate: account?.isPrivate ?? null, isVerified: account?.isVerified ?? null,
        counts: { followers: metric.followers, following: metric.following, posts: metric.posts } } : null };
    });
  }
  async removeRegisteredProfile(username: string) {
    const name = validateUsername(username);
    const removed = await this.registrations.deleteOne({ _id: `instagram:${name}` });
    if (!removed.deletedCount) throw new NotFoundException('Registered profile not found');
    await this.monitors.updateOne({ _id: `profile:${name}` },
      { $set: { enabled: false, updated_at: iso() } });
    await this.queue.cancelProfileJobs(name);
    return { removed: true, username: name };
  }
  async registerProfile(raw: unknown) {
    const value = profileRegistration(raw);
    const id = `instagram:${value.username}`;
    const at = iso();
    await this.registrations.updateOne({ _id: id }, {
      $set: { ...value, updated_at: at },
      $unset: { limit: '' },
      $setOnInsert: { created_at: at, next_run_at: at },
    }, { upsert: true });
    if (value.enabled) {
      // A lightweight first reading must not wait for publication discovery.
      await this.queue.enqueue('metrics', value.username);
      await this.queue.prioritizeRegisteredPosts(value.username);
      const snapshot = await this.database.models.profiles.findOne({ _id: value.username },
        { fetchedAt: 1, isPrivate: 1, isVerified: 1, counts: 1 }).lean();
      if (!snapshot || typeof snapshot.isPrivate !== 'boolean' || typeof snapshot.isVerified !== 'boolean'
        || typeof snapshot.counts?.followers !== 'number')
        await this.queue.enqueue('profile', value.username, '50');
      await this.queue.enqueueInitialAnalysis(value.username);
    }
    return this.registrations.findOne({ _id: id }).lean();
  }
  async registeredProfile(username: string) {
    const name = validateUsername(username);
    const profile = await this.registrations.findOne({ _id: `instagram:${name}` }).lean();
    if (!profile) throw new NotFoundException('Registered profile not found');
    const [snapshot, history, posts, postCount, analysis] = await Promise.all([
      this.database.models.profiles.findOne({ _id: name }).lean(),
      this.database.models.metrics.find(visibleMetricFilter(name)).sort({ capturedAt: -1 }).limit(10000).lean(),
      this.database.models.posts.find({ sourceKeys: `profile:${name}` }).sort({ firstSeen: -1 }).limit(2000).lean(),
      this.database.models.posts.countDocuments({ sourceKeys: `profile:${name}` }),
      this.database.models.analyses.findOne({ _id: `instagram:${name}` }).lean(),
    ]);
    const commentCounts = posts.length ? await this.database.collection('comments').aggregate<{
      _id: string; count: number }>([
      { $match: { shortcode: { $in: posts.map(post => post.shortcode) }, isPlaceholder: false } },
      { $group: { _id: '$shortcode', count: { $sum: 1 } } },
    ]).toArray() : [];
    const collectedComments = new Map(commentCounts.map(row => [row._id, row.count]));
    const displaySnapshot = snapshot ? { ...snapshot, counts: { ...snapshot.counts,
      posts: snapshot.counts?.posts ?? history.find(metric => typeof metric.posts === 'number')?.posts ?? null,
    } } : null;
    return { registration: profile, snapshot: displaySnapshot, history, postCount, posts: posts.map(post => ({
      shortcode: post.shortcode, type: post.type, url: post.url, firstSeen: post.firstSeen,
      lastSeen: post.lastSeen, media: post.publishedSnapshot?.media ?? post.media ?? null,
      coverage: post.publishedSnapshot?.coverage ?? post.coverage ?? null,
      isDeleted: post.isDeleted === true, deletedAt: post.deletedAt ?? null,
      preview: post.preview ?? null,
      collectedCommentCount: collectedComments.get(post.shortcode) ?? 0,
      readyForDisplay: publicationVisible(post), mappingCheckpoint: post.mappingCheckpoint ?? null,
      metricsHistory: post.metricsHistory ?? [],
    })), analysis };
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

  async terms() { return this.monitors.find({ kind: 'term' }).sort({ term: 1 }).toArray(); }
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
  async hashtags() { return (await this.terms()).filter(t => t.search_type === 'hashtag'); }
  async saveHashtag(raw: unknown) {
    const data = raw as Record<string, unknown>;
    return this.saveTerm({ ...data, term: data?.hashtag ?? data?.term, kind: 'hashtag' });
  }

  async accountPosts(id: string, rawLimit?: string) {
    this.validateId(id);
    const limit = this.resultLimit(rawLimit);
    const monitor = await this.monitors.findOne({ id, kind: 'profile' });
    if (!monitor) return [];
    const posts = await this.posts.find({ sourceKeys: `profile:${monitor.username}`,
      geographicStatus: { $ne: 'excluded' } }).sort({ lastSeen: -1 }).limit(limit).toArray();
    return posts.map(post => ({ shortcode: post.shortcode, type: post.type, url: post.url,
      first_seen: post.firstSeen, last_seen: post.lastSeen,
      geographic_status: post.geographicStatus, country_code: post.countryCode,
      caption: post.media?.caption ?? null, metrics: post.media?.metrics ?? null,
      monitor_id: monitor.id, monitored_profile: monitor.username, profile_url: monitor.url }));
  }
  async refreshRelationships(id: string) {
    this.validateId(id);
    const monitor = await this.monitors.findOne({ id, kind: 'profile', enabled: true, observeFollowers: true });
    if (!monitor?.username) throw new NotFoundException('Enabled profile monitor not found');
    return this.queue.enqueue('social', monitor.username);
  }
  async relationships(id: string, direction: string, rawLimit?: string, rawOffset?: string) {
    this.validateId(id);
    if (direction !== 'followers' && direction !== 'following')
      throw new BadRequestException('direction must be followers or following');
    const monitor = await this.monitors.findOne({ id, kind: 'profile' });
    if (!monitor?.username) throw new NotFoundException('Profile monitor not found');
    const limit = this.resultLimit(rawLimit);
    const offset = rawOffset === undefined ? 0 : Number(rawOffset);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new BadRequestException('Invalid offset');
    const [snapshot, latest] = await Promise.all([
      this.database.collection<Document & { _id: string }>('social_snapshots').findOne({ _id: `${monitor.username}:${direction}` }),
      this.database.collection('social_snapshot_history').find({ profile: monitor.username, direction })
        .sort({ capturedAt: -1 }).limit(1).next(),
    ]);
    const members = ((latest?.members ?? []) as Array<{ username: string; accountKey: string }>)
      .slice().sort((a, b) => a.username.localeCompare(b.username));
    const page = members.slice(offset, offset + limit);
    return { monitor: { id, username: monitor.username }, direction,
      reportedCount: snapshot?.reportedCount ?? null, observedCount: snapshot?.observedCount ?? 0,
      status: snapshot?.status ?? 'not_collected', capturedAt: snapshot?.capturedAt ?? null,
      items: page, nextOffset: members.length > offset + limit ? offset + limit : null };
  }
  async relationshipSnapshots(id: string, direction: string, rawLimit?: string) {
    this.validateId(id);
    if (direction !== 'followers' && direction !== 'following')
      throw new BadRequestException('direction must be followers or following');
    const monitor = await this.monitors.findOne({ id, kind: 'profile' });
    if (!monitor?.username) throw new NotFoundException('Profile monitor not found');
    const limit = Math.min(50, this.resultLimit(rawLimit ?? '10'));
    const items = await this.database.collection('social_snapshot_history')
      .find({ profile: monitor.username, direction })
      .sort({ capturedAt: -1 }).limit(limit).toArray();
    return { monitor: { id, username: monitor.username }, direction, items };
  }
  async compareRelationshipSnapshots(id: string, direction: string, from: string, to: string) {
    this.validateId(id); this.validateId(from); this.validateId(to);
    if (direction !== 'followers' && direction !== 'following')
      throw new BadRequestException('direction must be followers or following');
    const monitor = await this.monitors.findOne({ id, kind: 'profile' });
    if (!monitor?.username) throw new NotFoundException('Profile monitor not found');
    const collection = this.database.collection<Document & { _id: string }>('social_snapshot_history');
    const [a, b] = await Promise.all([
      collection.findOne({ _id: from, profile: monitor.username, direction }),
      collection.findOne({ _id: to, profile: monitor.username, direction }),
    ]);
    if (!a || !b) throw new NotFoundException('Snapshot not found');
    const oldNames = new Set((a.members as Array<{ username: string }>).map(m => m.username));
    const newNames = new Set((b.members as Array<{ username: string }>).map(m => m.username));
    const newlyObserved = [...newNames].filter(name => !oldNames.has(name)).sort();
    const missingFromSample = [...oldNames].filter(name => !newNames.has(name)).sort();
    return { profile: monitor.username, direction, from: { id: from, capturedAt: a.capturedAt,
      status: a.status, observedCount: a.observedCount, reportedCount: a.reportedCount },
      to: { id: to, capturedAt: b.capturedAt, status: b.status,
        observedCount: b.observedCount, reportedCount: b.reportedCount },
      newlyObserved, missingFromSample, confirmedChanges: a.complete === true && b.complete === true };
  }
  async commonRelationships(id: string, otherId: string, direction: string, rawLimit?: string) {
    this.validateId(id); this.validateId(otherId);
    if (id === otherId) throw new BadRequestException('Choose two different monitors');
    if (direction !== 'followers' && direction !== 'following')
      throw new BadRequestException('direction must be followers or following');
    const [left, right] = await Promise.all([
      this.monitors.findOne({ id, kind: 'profile' }), this.monitors.findOne({ id: otherId, kind: 'profile' }),
    ]);
    if (!left?.username || !right?.username) throw new NotFoundException('Profile monitor not found');
    const [a, b, sa, sb] = await Promise.all([
      this.database.collection('social_snapshot_history').find({ profile: left.username, direction })
        .sort({ capturedAt: -1 }).limit(1).next(),
      this.database.collection('social_snapshot_history').find({ profile: right.username, direction })
        .sort({ capturedAt: -1 }).limit(1).next(),
      this.database.collection<Document & { _id: string }>('social_snapshots').findOne({ _id: `${left.username}:${direction}` }),
      this.database.collection<Document & { _id: string }>('social_snapshots').findOne({ _id: `${right.username}:${direction}` }),
    ]);
    const names = new Set(((a?.members ?? []) as Array<{ username: string }>).map(edge => edge.username));
    const common = [...new Set(((b?.members ?? []) as Array<{ username: string }>)
      .map(edge => edge.username).filter(name => names.has(name)))].sort();
    const limit = this.resultLimit(rawLimit);
    return { direction, profiles: [left.username, right.username], observedCommonCount: common.length,
      coverage: [sa, sb].map((s, i) => ({ username: i ? right.username : left.username,
        status: s?.status ?? 'not_collected', reportedCount: s?.reportedCount ?? null,
        observedCount: s?.observedCount ?? 0, capturedAt: s?.capturedAt ?? null })),
      items: common.slice(0, limit), truncated: common.length > limit };
  }
  async monitorComments(kind: 'profile' | 'term', id: string, rawLimit?: string, rawOffset?: string) {
    this.validateId(id);
    const limit = this.resultLimit(rawLimit);
    const offset = rawOffset === undefined ? 0 : Number(rawOffset);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new BadRequestException('Invalid offset');
    const monitor = await this.monitors.findOne({ id, kind });
    if (!monitor) throw new NotFoundException('Monitor not found');
    const key = kind === 'profile' ? `profile:${monitor.username}` : `term:${id}`;
    const comments = await this.database.collection<CommentRow>('comments')
      .find({ sourceKeys: key, geographicStatus: { $ne: 'excluded' } })
      .sort({ createdAt: -1, _id: 1 }).skip(offset).limit(limit + 1).toArray();
    const page = comments.slice(0, limit);
    const posts = await this.posts.find({ _id: { $in: [...new Set(page.map(c => c.shortcode))] } },
      { projection: { shortcode: 1, url: 1, media: 1, geographicStatus: 1, countryCode: 1 } }).toArray();
    const byPost = new Map(posts.map(post => [post.shortcode, post]));
    const items = page.map(c => {
      const post = byPost.get(c.shortcode);
      return { ...c, id: c._id, comment_url: c.url, author_username: c.author?.username ?? c.username,
        author_url: c.author?.url ?? c.profileUrl, author_instagram_id: c.author?.instagramId ?? null,
        author_name: c.author?.fullName ?? null, author_verified: c.author?.isVerified ?? null,
        post_url: post?.url ?? null, post_caption: post?.media?.caption ?? null,
        post_metrics: post?.media?.metrics ?? null, geographic_status: c.geographicStatus,
        country_code: c.countryCode };
    });
    return { monitor: { id: monitor.id, name: kind === 'profile' ? monitor.username : monitor.term,
      url: monitor.url, type: kind === 'profile' ? 'profile' : monitor.search_type },
      items, nextOffset: comments.length > limit ? offset + limit : null };
  }
  async termPosts(id: string, rawLimit?: string) {
    this.validateId(id);
    const limit = this.resultLimit(rawLimit);
    const term = await this.monitors.findOne({ id, kind: 'term' });
    if (!term) return [];
    const posts = await this.posts.find({ geographicStatus: { $ne: 'excluded' },
      $or: [{ sourceKeys: `term:${id}` }, { 'termMatches.id': id }] })
      .sort({ lastSeen: -1 }).limit(limit).toArray();
    return posts.map(post => {
      const match = post.termMatches?.find(m => m.id === id);
      return { shortcode: post.shortcode, first_seen: match?.firstSeen ?? post.firstSeen,
        last_seen: match?.lastSeen ?? post.lastSeen, match_types: [...(match ? ['caption'] : []),
          ...(post.sourceKeys.includes(`term:${id}`) ? ['search'] : [])],
        term_id: id, term: term.term, term_url: term.url, url: post.url, type: post.type,
        owner_id: post.media?.owner?.instagramId ?? null, metrics: post.media?.metrics ?? null,
        matched_text: match?.matchedText ?? null };
    });
  }
  async feed() { return this.monitors.findOne({ _id: 'feed' }); }
  async saveFeed(raw: unknown) {
    const v = monitoringInput(raw);
    const at = iso();
    await this.monitors.updateOne({ _id: 'feed' }, { $set: { kind: 'feed', enabled: v.enabled,
      interval_seconds: v.interval, item_limit: v.limit, next_run_at: at, updated_at: at },
    $setOnInsert: { id: 'feed', created_at: at } }, { upsert: true });
    return this.monitors.findOne({ _id: 'feed' });
  }
  private resultLimit(raw?: string) {
    const limit = raw === undefined ? 100 : Number(raw);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
      throw new BadRequestException('Invalid limit');
    return limit;
  }
  private validateId(value: string) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))
      throw new BadRequestException('Invalid monitor ID');
  }
}
