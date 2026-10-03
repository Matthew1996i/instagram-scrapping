import { Injectable, Logger, OnApplicationShutdown, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { type Collection, type Db, type Document } from 'mongodb';
import { createConnection, type Connection } from 'mongoose';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { validateUsername } from './config';
import type { CollectionCoverage, Comment, CommentsResult, LikesResult, Media, Profile } from './instagram.types';
import { CaptureJournal, type CaptureEvent } from './capture-journal';
import { captureHash } from './capture-deduplication';
import { countryCatalog } from './geography';
import { ensureMongoIndexes, projectCapture } from './mongo-projection';
import { logger } from './logging';
import { createDomainModels, type DomainModels } from './mongoose-models';
import type { RelationshipCapture } from './social-graph';

type Row = Document & { _id: string };
const iso = () => new Date().toISOString();

@Injectable()
export class MongoDatabaseService implements OnModuleInit, OnModuleDestroy, OnApplicationShutdown {
  private readonly log = new Logger(MongoDatabaseService.name);
  private connection?: Connection;
  models!: DomainModels;
  private get database(): Db {
    if (!this.connection?.db) throw new Error('Mongoose connection is not ready');
    return this.connection.db;
  }
  private readonly journal = new CaptureJournal(resolve(process.env.CAPTURE_SPOOL_DIR || './data/capture-spool'),
    event => this.commitCapture(event), source => source);
  private replayTimer?: NodeJS.Timeout;
  private replaying?: Promise<unknown>;

  collection<T extends Document = Document>(name: string): Collection<T> { return this.database.collection<T>(name); }

  async onModuleInit(): Promise<void> {
    if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in .env');
    this.connection = await createConnection(process.env.MONGODB_URI, {
      dbName: process.env.MONGODB_DATABASE || 'instagram', maxPoolSize: 5,
      serverSelectionTimeoutMS: 5000, autoIndex: false,
    }).asPromise();
    this.models = createDomainModels(this.connection);
    await ensureMongoIndexes(this.database);
    await this.journal.replay();
    await this.importLegacyProfiles();
    this.replayTimer = setInterval(() => {
      if (this.replaying) return;
      this.replaying = this.journal.replay().catch(() => this.log.warn('Capture journal pending; data retained on disk'))
        .finally(() => { this.replaying = undefined; });
    }, 30_000);
    this.replayTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.replayTimer) clearInterval(this.replayTimer);
    await this.replaying;
  }
  async onApplicationShutdown(): Promise<void> { await this.connection?.close(); }

  private async commitCapture(event: CaptureEvent): Promise<void> {
    const started = Date.now();
    try {
      // The on-disk journal remains until all idempotent projections finish.
      await projectCapture(this.database, event);
      const hash = captureHash(event.payload);
      const id = `${event.kind}:${event.source}:${hash}`;
      await this.collection<Row>('capture_receipts').updateOne({ kind: event.kind, source: event.source, hash }, {
        $setOnInsert: { _id: id, firstCapturedAt: event.capturedAt },
        $set: { lastCapturedAt: event.capturedAt },
      }, { upsert: true });
      const payload = event.payload as { links?: unknown[]; comments?: unknown[]; users?: unknown[] };
      const count = Array.isArray(event.payload) ? event.payload.length
        : payload.links?.length ?? payload.comments?.length ?? payload.users?.length ?? 1;
      logger().info({ component: 'database', event: 'capture_committed', captureId: event.id,
        source: event.source, kind: event.kind, itemCount: count, durationMs: Date.now() - started }, 'capture_committed');
    } catch {
      throw new ServiceUnavailableException('Captured data retained in local journal; database unavailable');
    }
  }

  async health(): Promise<boolean> {
    try { await this.database.command({ ping: 1 }); return true; } catch { return false; }
  }

  async captureLinks(links: Profile['links'], source: string): Promise<void> {
    if (links.length) await this.journal.save('links', source, links);
  }
  async discoveredLinks(username: string): Promise<Profile['links']> {
    const rows = await this.collection<Row>('posts').find({ sourceKeys: `profile:${validateUsername(username)}` },
      { projection: { shortcode: 1, type: 1, url: 1, preview: 1, media: 1 } }).toArray();
    return rows.map(row => ({ shortcode: row.shortcode as string, type: row.type === 'reel' ? 'reel' : 'post',
      url: row.url as string, preview: row.preview as Profile['links'][number]['preview'] | undefined }));
  }
  async saveProfileMetric(metric: { username: string; capturedAt: string; followers: number | null;
    following: number | null; posts: number | null }): Promise<void> {
    await this.models.metrics.create({ _id: `${metric.username}:${metric.capturedAt}`, ...metric });
  }
  async saveProfile(profile: Profile): Promise<void> { await this.journal.save('profile', `profile:${profile.username}`, profile); }
  async saveMedia(media: Media): Promise<void> { await this.journal.save('media', `media:${media.shortcode}`, media); }
  async saveComments(shortcode: string, comments: Comment[], result?: CommentsResult): Promise<void> {
    await this.journal.save('comments', `media:${shortcode}`, { ...result, shortcode, comments });
  }
  async saveLikes(result: LikesResult): Promise<void> { await this.journal.save('likes', `media:${result.shortcode}`, result); }
  async saveFeed(links: Profile['links']): Promise<void> { await this.journal.save('feed', 'feed', links); }
  async saveRelationshipCapture(capture: RelationshipCapture): Promise<void> {
    await this.journal.save('relationship', `profile:${capture.username}:${capture.direction}`, capture);
  }

  async geography(shortcode: string) {
    const post = await this.collection<Row>('posts').findOne({ _id: shortcode }, {
      projection: { geographicStatus: 1, countryCode: 1, geographicReason: 1 },
    });
    return post ? { status: post.geographicStatus, countryCode: post.countryCode,
      reason: post.geographicReason } : undefined;
  }

  async commentProgress(shortcode: string) {
    const [post, comments] = await Promise.all([
      this.collection<Row>('posts').findOne({ _id: shortcode }, { projection: { type: 1, coverage: 1 } }),
      this.collection<Row>('comments').find({ shortcode, isPlaceholder: false, isDeleted: { $ne: true } }).toArray(),
    ]);
    return { type: post?.type === 'reel' ? 'reel' as const : 'post' as const,
      coverage: (post?.coverage as Record<string, CollectionCoverage> | undefined)?.comments,
      repliesCoverage: (post?.coverage as Record<string, CollectionCoverage> | undefined)?.replies,
      comments: comments as unknown as Comment[] };
  }

  async visibleLinks(links: Profile['links']): Promise<Profile['links']> {
    if (!links.length) return links;
    const excluded = await this.collection<Row>('posts').find({ _id: { $in: links.map(p => p.shortcode) },
      geographicStatus: 'excluded' }, { projection: { _id: 1 } }).toArray();
    const set = new Set(excluded.map(p => p._id));
    return links.filter(p => !set.has(p.shortcode));
  }

  async mediaSnapshot(shortcode: string) {
    const post = await this.collection<Row>('posts').findOne({ _id: shortcode });
    if (!post) return null;
    const media = (post.publishedSnapshot?.media ?? post.media) as Media | undefined;
    const [comments, likes] = await Promise.all([
      this.collection<Row>('comments').find({ shortcode, isPlaceholder: false }).sort({ createdAt: 1, _id: 1 }).toArray(),
      this.collection<Row>('likes').find({ shortcode }).sort({ 'account.username': 1 }).toArray(),
    ]);
    const account = (a: any) => a ? { id: a.instagramId ? `ig:${a.instagramId}` : `username:${a.username}`,
      instagram_id: a.instagramId ?? null, username: a.username, url: a.url,
      full_name: a.fullName ?? null, profile_picture_url: a.profilePictureUrl ?? null,
      is_verified: a.isVerified ?? null, is_private: a.isPrivate ?? null } : null;
    const mapComment = (c: Row) => ({ id: c._id, shortcode: c.shortcode, username: c.username,
      text: c.text, created_at: c.createdAt ?? null, like_count: c.likeCount ?? null,
      fetched_at: c.fetchedAt, author_id: c.authorId ?? null, parent_id: c.parentId ?? null,
      post_url: c.postUrl ?? null, profile_url: c.profileUrl ?? null, url: c.url ?? null,
      reply_count: c.replyCount ?? null, is_placeholder: false, author: account(c.author),
      is_deleted: c.isDeleted === true, deleted_at: c.deletedAt ?? null });
    const metricsHistory = (post.metricsHistory ?? []).map((entry: any) => ({
      shortcode, captured_at: entry.fetchedAt, like_count: entry.metrics?.likeCount ?? null,
      comment_count: entry.metrics?.commentCount ?? null, share_count: entry.metrics?.shareCount ?? null,
      repost_count: entry.metrics?.repostCount ?? null, view_count: entry.metrics?.viewCount ?? null,
      play_count: entry.metrics?.playCount ?? null, save_count: entry.metrics?.saveCount ?? null,
    })).reverse();
    return {
      shortcode, type: post.type, url: post.url, first_seen: post.firstSeen, last_seen: post.lastSeen,
      is_deleted: post.isDeleted === true, deleted_at: post.deletedAt ?? null,
      geographic_status: post.geographicStatus, country_code: post.countryCode, geographic_reason: post.geographicReason,
      media_id: media?.mediaId ?? null, caption: media?.caption ?? null, title: media?.title ?? null,
      description: media?.description ?? null, image_url: media?.imageUrl ?? null,
      preview: post.preview ?? null,
      video_url: media?.videoUrl ?? null, published_at: media?.publishedAt ?? null,
      metrics: media?.metrics ?? null, comments_disabled: media?.commentsDisabled ?? null,
      like_count_hidden: media?.likeCountHidden ?? null,
      is_paid_partnership: media?.isPaidPartnership ?? null,
      accessibility_caption: media?.accessibilityCaption ?? null,
      author: account(media?.owner), location: media?.location ?? null,
      comments: comments.map(mapComment),
      likes: likes.map(l => ({ ...account(l.account), first_seen: l.firstSeen, last_seen: l.lastSeen })),
      metricsHistory, assets: media?.assets ?? [],
      sources: (post.sources ?? []).map((s: any) => ({ shortcode, source: s.key,
        first_seen: s.firstSeen, last_seen: s.lastSeen })),
      coverage: Object.entries(post.coverage ?? {}).map(([kind, value]) => ({ shortcode, kind, ...(value as object) })),
      terms: post.termMatches ?? [], hashtags: media?.hashtags ?? [], mentions: media?.mentions ?? [],
    };
  }

  async profiles(): Promise<Record<string, Profile>> {
    const docs = await this.collection<Row>('profiles').find().sort({ username: 1 }).toArray();
    return Object.fromEntries(docs.map(d => [d.username, {
      username: d.username, url: d.url, title: d.title, description: d.description,
      imageUrl: d.imageUrl, links: d.links, fetchedAt: d.fetchedAt,
    }]));
  }

  async geographyPolicy() {
    const settings = await this.collection<Row>('settings').findOne({ _id: 'geography' });
    return { settings: settings ? { enabled: settings.enabled, collect_unconfirmed: settings.collectUnconfirmed,
      applies_from: settings.appliesFrom } : null,
      allowedCountries: countryCatalog.filter(c => (settings?.allowedCountries ?? ['BR', 'US']).includes(c.code)) };
  }

  private async importLegacyProfiles(): Promise<void> {
    let profiles: Record<string, Profile>;
    try { profiles = JSON.parse(await readFile(resolve(process.env.DATA_FILE || './data/collections.json'), 'utf8')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.log.warn('Legacy JSON collection could not be imported');
      return;
    }
    for (const profile of Object.values(profiles)) {
      try { validateUsername(profile.username); await this.saveProfile(profile); }
      catch { this.log.warn('Skipped invalid legacy profile'); }
    }
  }
}
