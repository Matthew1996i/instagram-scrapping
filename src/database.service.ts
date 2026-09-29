import { Injectable, Logger, OnApplicationShutdown, OnModuleInit, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { Pool } from 'pg';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { positiveInteger, validateUsername } from './config';
import type { Comment, CommentsResult, LikesResult, Media, Profile } from './instagram.types';
import { RELATIONAL_SCHEMA } from './relational-schema';
import { projectCapture } from './capture-projection';
import { CaptureJournal, type CaptureEvent } from './capture-journal';
import { GEOGRAPHY_SCHEMA, locateCountry } from './geography';
import { backfillCaptureHashes, captureHash } from './capture-deduplication';
import { logger } from './logging';

export const DATABASE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS capture_events (
    id uuid PRIMARY KEY, kind text NOT NULL, source text NOT NULL,
    captured_at timestamptz NOT NULL, payload jsonb NOT NULL
  );
  CREATE TABLE IF NOT EXISTS captured_posts (
    shortcode text PRIMARY KEY, type text NOT NULL, url text NOT NULL,
    first_seen timestamptz NOT NULL, last_seen timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS post_sources (
    shortcode text NOT NULL REFERENCES captured_posts(shortcode), source text NOT NULL,
    first_seen timestamptz NOT NULL, last_seen timestamptz NOT NULL,
    PRIMARY KEY(shortcode,source)
  );
  CREATE TABLE IF NOT EXISTS profiles (
    username text PRIMARY KEY,
    url text NOT NULL,
    title text,
    description text,
    image_url text,
    links jsonb NOT NULL DEFAULT '[]',
    fetched_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS media (
    shortcode text PRIMARY KEY,
    type text NOT NULL CHECK (type IN ('post', 'reel')),
    url text NOT NULL,
    title text,
    description text,
    image_url text,
    video_url text,
    published_at timestamptz,
    fetched_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS comments (
    id text PRIMARY KEY,
    shortcode text NOT NULL,
    username text NOT NULL,
    text text NOT NULL,
    created_at timestamptz,
    like_count integer NOT NULL DEFAULT 0,
    fetched_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS comments_shortcode_idx ON comments(shortcode);
  CREATE TABLE IF NOT EXISTS feed_items (
    shortcode text PRIMARY KEY,
    type text NOT NULL CHECK (type IN ('post', 'reel')),
    url text NOT NULL,
    fetched_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS collection_jobs (
    id uuid PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('profile','feed','post','reel','comments')),
    target text NOT NULL,
    item_limit integer NOT NULL,
    dedupe_key text NOT NULL,
    state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','completed','failed')),
    attempts integer NOT NULL DEFAULT 0,
    max_attempts integer NOT NULL DEFAULT 5,
    available_at timestamptz NOT NULL DEFAULT now(),
    lease_until timestamptz,
    owner uuid,
    result jsonb,
    last_error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX IF NOT EXISTS collection_jobs_pending_key ON collection_jobs(dedupe_key)
    WHERE state IN ('queued','running');
  CREATE INDEX IF NOT EXISTS collection_jobs_claim_idx ON collection_jobs(state,available_at);
`;

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy, OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly pool = new Pool({
    host: process.env.POSTGRES_HOST || '127.0.0.1',
    port: positiveInteger(process.env.POSTGRES_PORT, 55436, 'POSTGRES_PORT'),
    database: process.env.POSTGRES_DB || 'instagram',
    user: process.env.POSTGRES_USER || 'instagram',
    password: process.env.POSTGRES_PASSWORD,
    max: 5, connectionTimeoutMillis: 5000, statement_timeout: 10_000,
  });
  private readonly journal = new CaptureJournal(resolve(process.env.CAPTURE_SPOOL_DIR || './data/capture-spool'),
    (event) => this.commitCapture(event));
  private replayTimer?: NodeJS.Timeout;
  private replaying?: Promise<unknown>;

  async onModuleInit(): Promise<void> {
    this.pool.on('error', () => this.logger.error('Database connection lost'));
    if (!process.env.POSTGRES_PASSWORD) throw new Error('Set POSTGRES_PASSWORD in .env');
    const migration=await this.pool.connect();
    try {
      await migration.query("BEGIN; SET LOCAL statement_timeout='120s'");
      await migration.query(DATABASE_SCHEMA);
      await migration.query(RELATIONAL_SCHEMA);
      await migration.query(GEOGRAPHY_SCHEMA);
      await backfillCaptureHashes(migration);
      for(const location of (await migration.query('SELECT id,latitude,longitude FROM locations WHERE country_code IS NULL')).rows){
        const country=locateCountry(location.latitude,location.longitude);
        if(country.countryCode)await migration.query('UPDATE locations SET country_code=$2,country_source=$3 WHERE id=$1',[location.id,country.countryCode,country.countrySource]);
      }
      await migration.query('COMMIT');
    } catch(error){await migration.query('ROLLBACK').catch(()=>undefined);throw error;}
    finally{migration.release();}
    await this.journal.replay();
    await this.importLegacyProfiles();
    this.replayTimer = setInterval(() => {
      if (this.replaying) return;
      this.replaying = this.journal.replay().catch(() => this.logger.warn('Capture journal pending; data retained on disk'))
        .finally(() => { this.replaying = undefined; });
    }, 30_000);
    this.replayTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.replayTimer) clearInterval(this.replayTimer);
    await this.replaying;
  }
  async onApplicationShutdown(): Promise<void> { await this.pool.end(); }

  async captureLinks(links: Profile['links'], source: string): Promise<void> {
    if (links.length) await this.journal.save('links', source, links);
  }

  private async commitCapture(event: CaptureEvent): Promise<void> {
    const client = await this.pool.connect().catch(() => { throw new ServiceUnavailableException('Captured data retained in local journal; database unavailable'); });
    try {
      await client.query('BEGIN');
      // Event and all relational projections commit together. A replay cannot duplicate them.
      const inserted = await client.query(`INSERT INTO capture_events(id,kind,source,captured_at,first_captured_at,payload,content_hash) VALUES($1,$2,$3,$4,$4,$5,$6)
        ON CONFLICT(kind,source,content_hash) DO UPDATE SET captured_at=GREATEST(capture_events.captured_at,EXCLUDED.captured_at),
        first_captured_at=LEAST(capture_events.first_captured_at,EXCLUDED.first_captured_at),
        payload=CASE WHEN capture_events.captured_at<=EXCLUDED.captured_at THEN EXCLUDED.payload ELSE capture_events.payload END RETURNING id`,
      [event.id, event.kind, event.source, event.capturedAt, JSON.stringify(event.payload),captureHash(event.payload)]);
      await projectCapture(client, {...event,id:inserted.rows[0].id});
      await client.query('COMMIT');
      const payload=event.payload as {links?:unknown[];comments?:unknown[];users?:unknown[]};
      const items=Array.isArray(event.payload)?event.payload.length:payload.links?.length??payload.comments?.length??payload.users?.length??1;
      logger().info({component:'database',event:'capture_committed',captureId:inserted.rows[0].id,kind:event.kind,
        itemCount:items,deduplicated:inserted.rows[0].id!==event.id},'capture_committed');
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
      throw new ServiceUnavailableException('Captured data retained in local journal; database unavailable');
    } finally { client.release(); }
  }

  async health(): Promise<boolean> {
    try { await this.pool.query('SELECT 1'); return true; } catch { return false; }
  }

  async query(sql: string, values: unknown[] = []) {
    try { return await this.pool.query(sql, values); }
    catch { throw new ServiceUnavailableException('Database operation failed'); }
  }

  async saveProfile(profile: Profile): Promise<void> {
    await this.journal.save('profile', `profile:${profile.username}`, profile);
  }

  async saveMedia(media: Media): Promise<void> {
    await this.journal.save('media', `media:${media.shortcode}`, media);
  }

  async saveComments(shortcode: string, comments: Comment[], result?: CommentsResult): Promise<void> {
    await this.journal.save('comments', `media:${shortcode}`, { ...result, shortcode, comments });
  }

  async saveLikes(result: LikesResult): Promise<void> {
    await this.journal.save('likes', `media:${result.shortcode}`, result);
  }

  async saveFeed(links: Profile['links']): Promise<void> {
    await this.journal.save('feed', 'feed', links);
  }

  async geography(shortcode:string) {
    return (await this.query('SELECT geographic_status AS status,country_code AS "countryCode",geographic_reason AS reason FROM captured_posts WHERE shortcode=$1',[shortcode])).rows[0];
  }
  async visibleLinks(links:Profile['links']) {
    if(!links.length)return links;
    const excluded=new Set((await this.query("SELECT shortcode FROM captured_posts WHERE shortcode=ANY($1::text[]) AND geographic_status='excluded'",[links.map(p=>p.shortcode)])).rows.map(r=>r.shortcode));
    return links.filter(p=>!excluded.has(p.shortcode));
  }

  async mediaSnapshot(shortcode: string) {
    const post = await this.query(`SELECT p.*,m.media_id,m.caption,m.title,m.description,m.image_url,m.video_url,m.published_at,
      m.metrics,m.comments_disabled,m.like_count_hidden,m.is_paid_partnership,m.accessibility_caption,
      to_jsonb(a) AS author,to_jsonb(l) AS location FROM captured_posts p
      LEFT JOIN media m USING(shortcode) LEFT JOIN accounts a ON a.id=m.owner_id
      LEFT JOIN locations l ON l.id=m.location_id WHERE p.shortcode=$1`,[shortcode]);
    if (!post.rowCount) return null;
    const [comments, likes, metrics, assets, sources, coverage, terms, hashtags, mentions] = await Promise.all([
      this.query(`SELECT c.*,to_jsonb(a) AS author FROM comments c LEFT JOIN accounts a ON a.id=c.author_id
        WHERE c.shortcode=$1 AND NOT c.is_placeholder ORDER BY c.created_at NULLS LAST,c.id`,[shortcode]),
      this.query(`SELECT a.*,l.first_seen,l.last_seen FROM post_likes l JOIN accounts a ON a.id=l.account_id WHERE l.shortcode=$1 ORDER BY a.username`,[shortcode]),
      this.query('SELECT * FROM media_metrics WHERE shortcode=$1 ORDER BY captured_at DESC LIMIT 100',[shortcode]),
      this.query('SELECT * FROM media_assets WHERE shortcode=$1 ORDER BY position',[shortcode]),
      this.query(`SELECT s.*,p.url AS post_url,a.username AS profile_username,a.url AS profile_url,t.term,t.url AS term_url
        FROM post_sources s JOIN captured_posts p USING(shortcode) LEFT JOIN accounts a ON a.id=s.profile_account_id
        LEFT JOIN monitored_terms t ON t.id=s.term_id WHERE s.shortcode=$1 ORDER BY s.source`,[shortcode]),
      this.query('SELECT * FROM collection_coverage WHERE shortcode=$1 ORDER BY kind',[shortcode]),
      this.query(`SELECT t.id,t.term,t.url,p.matched_text,LEAST(p.first_seen,s.first_seen) AS first_seen,
        GREATEST(p.last_seen,s.last_seen) AS last_seen,(s.term_id IS NOT NULL) AS matched_by_search,(p.term_id IS NOT NULL) AS matched_by_caption
        FROM monitored_terms t LEFT JOIN term_posts p ON p.term_id=t.id AND p.shortcode=$1
        LEFT JOIN post_sources s ON s.term_id=t.id AND s.shortcode=$1
        WHERE p.term_id IS NOT NULL OR s.term_id IS NOT NULL`,[shortcode]),
      this.query('SELECT hashtag FROM post_hashtags WHERE shortcode=$1 ORDER BY hashtag',[shortcode]),
      this.query('SELECT a.* FROM post_mentions p JOIN accounts a ON a.id=p.account_id WHERE p.shortcode=$1',[shortcode]),
    ]);
    return { ...post.rows[0],comments:comments.rows,likes:likes.rows,metricsHistory:metrics.rows,assets:assets.rows,
      sources:sources.rows,coverage:coverage.rows,terms:terms.rows,hashtags:hashtags.rows.map(r=>r.hashtag),mentions:mentions.rows };
  }

  async profiles(): Promise<Record<string, Profile>> {
    const result = await this.query(`SELECT username,url,title,description,image_url AS "imageUrl",links,
      fetched_at AS "fetchedAt" FROM profiles ORDER BY username`);
    return Object.fromEntries(result.rows.map((row) => [row.username, { ...row, fetchedAt: row.fetchedAt.toISOString() }]));
  }

  private async importLegacyProfiles(): Promise<void> {
    let profiles: Record<string, Profile>;
    try { profiles = JSON.parse(await readFile(resolve(process.env.DATA_FILE || './data/collections.json'), 'utf8')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.logger.warn('Legacy JSON collection could not be imported');
      return;
    }
    for (const profile of Object.values(profiles)) {
      try { validateUsername(profile.username); await this.saveProfile(profile); }
      catch { this.logger.warn('Skipped invalid legacy profile'); }
    }
  }
}
