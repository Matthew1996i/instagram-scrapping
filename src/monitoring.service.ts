import { BadRequestException, Injectable, NotFoundException, OnModuleDestroy, OnApplicationBootstrap } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from './database.service';
import { QueueService } from './queue.service';
import { positiveInteger, validateUsername } from './config';
import { normalizeTerm } from './capture-projection';
import { logger } from './logging';

export function monitoringInput(value: unknown, term = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('JSON object required');
  const data = value as Record<string,unknown>;
  if (data.enabled !== undefined && typeof data.enabled !== 'boolean') throw new BadRequestException('enabled must be a boolean');
  const enabled = data.enabled ?? true;
  if (term) {
    if (typeof data.term !== 'string' || data.term.trim().length < 2 || data.term.trim().length > 200 || /[\u0000-\u001f]/.test(data.term)) throw new BadRequestException('term must have 2 to 200 characters');
    const interval=data.intervalSeconds??3600;const limit=data.limit??50;
    if(typeof interval!=='number'||!Number.isSafeInteger(interval)||interval<60||interval>2592000)throw new BadRequestException('Invalid intervalSeconds');
    if(typeof limit!=='number'||!Number.isSafeInteger(limit)||limit<1||limit>200)throw new BadRequestException('Invalid limit');
    const kind=data.kind??(data.term.trim().startsWith('#')?'hashtag':'keyword');
    if(kind!=='keyword'&&kind!=='hashtag')throw new BadRequestException('kind must be keyword or hashtag');
    const value=kind==='hashtag'?`#${data.term.trim().replace(/^#/,'').toLowerCase()}`:data.term.trim();
    if(kind==='hashtag'&&!/^#[\p{L}\p{N}_]{1,199}$/u.test(value))throw new BadRequestException('Invalid hashtag');
    return { term:value,normalized:normalizeTerm(value),kind,enabled,interval,limit };
  }
  const interval = data.intervalSeconds ?? 3600; const limit = data.limit ?? 50;
  if (typeof interval !== 'number' || !Number.isSafeInteger(interval) || interval < 60 || interval > 2592000) throw new BadRequestException('intervalSeconds must be between 60 and 2592000');
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new BadRequestException('limit must be between 1 and 200');
  return { enabled,interval,limit,username:typeof data.username==='string'?validateUsername(data.username):undefined };
}

@Injectable()
export class MonitoringService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private readonly log = logger().child({component:'monitoring'});
  constructor(private readonly database: DatabaseService, private readonly queue: QueueService) {}

  onApplicationBootstrap() {
    this.timer=setInterval(()=>this.tick(),5000); this.timer.unref(); this.tick();
  }
  async onModuleDestroy() { if(this.timer)clearInterval(this.timer); await this.active; }

  private tick() {
    if(this.active)return;
    this.active=this.schedule().catch(()=>this.log.warn({event:'monitoring_deferred'},'monitoring_deferred')).finally(()=>{this.active=undefined;});
  }

  async schedule() {
    const interval=positiveInteger(process.env.POLL_INTERVAL_SECONDS,3600,'POLL_INTERVAL_SECONDS');
    for(const username of (process.env.MONITOR_PROFILES||'').split(',').map(x=>x.trim()).filter(Boolean)) {
      await this.storeAccount(validateUsername(username),true,Math.max(60,interval),50,false);
    }
    await this.database.query(`INSERT INTO feed_monitor(id,enabled,interval_seconds,item_limit) VALUES(true,$1,$2,50) ON CONFLICT(id) DO NOTHING`,[process.env.MONITOR_FEED!=='false',Math.max(60,interval)]);
    const accounts=await this.database.query('SELECT * FROM monitored_accounts WHERE enabled AND next_run_at<=now() ORDER BY next_run_at LIMIT 100');
    for(const account of accounts.rows) {
      await this.queue.enqueue('profile',account.username,String(account.item_limit));
      await this.database.query(`UPDATE monitored_accounts SET next_run_at=now()+interval_seconds*interval '1 second',updated_at=now() WHERE id=$1`,[account.id]);
    }
    const feed=await this.database.query('SELECT * FROM feed_monitor WHERE enabled AND next_run_at<=now()');
    if(feed.rowCount) {
      await this.queue.enqueue('feed','',String(feed.rows[0].item_limit));
      await this.database.query(`UPDATE feed_monitor SET next_run_at=now()+interval_seconds*interval '1 second' WHERE id=true`);
    }
    const terms=await this.database.query('SELECT * FROM monitored_terms WHERE enabled AND next_run_at<=now() ORDER BY next_run_at LIMIT 100');
    for(const term of terms.rows) {
      await this.queue.enqueue('term',term.id,String(term.item_limit));
      await this.database.query(`UPDATE monitored_terms SET next_run_at=now()+interval_seconds*interval '1 second' WHERE id=$1`,[term.id]);
    }
  }

  async accounts() { return (await this.database.query('SELECT m.*,a.instagram_id FROM monitored_accounts m LEFT JOIN accounts a ON a.id=m.account_id ORDER BY m.username')).rows; }
  private async storeAccount(username:string,enabled:boolean,interval:number,limit:number,update=true) {
    const result=await this.database.query(`WITH known AS (
      SELECT id FROM accounts WHERE username=$2 ORDER BY (instagram_id IS NOT NULL) DESC,last_seen DESC LIMIT 1
    ), created AS (
      INSERT INTO accounts(id,username) SELECT 'username:'||$2,$2 WHERE NOT EXISTS(SELECT 1 FROM known)
      ON CONFLICT(id) DO UPDATE SET username=EXCLUDED.username RETURNING id
    ) INSERT INTO monitored_accounts(id,username,enabled,interval_seconds,item_limit,account_id)
      VALUES($1,$2,$3,$4,$5,COALESCE((SELECT id FROM known),(SELECT id FROM created)))
      ON CONFLICT(username) ${update ? `DO UPDATE SET enabled=EXCLUDED.enabled,interval_seconds=EXCLUDED.interval_seconds,
      item_limit=EXCLUDED.item_limit,account_id=EXCLUDED.account_id,next_run_at=now(),updated_at=now()` : 'DO NOTHING'} RETURNING *`,
    [randomUUID(),username,enabled,interval,limit]);
    if(result.rowCount) await this.database.query('UPDATE post_sources SET monitor_account_id=$1 WHERE source=$2 AND monitor_account_id IS NULL',[result.rows[0].id,`profile:${username}`]);
    return result.rows[0];
  }
  async saveAccount(raw:unknown) {
    const v=monitoringInput(raw);
    if(!v.username)throw new BadRequestException('username required');
    const saved=await this.storeAccount(v.username,v.enabled,v.interval,v.limit);
    this.log.info({event:'account_monitor_saved',monitorId:saved.id},'account_monitor_saved');return saved;
  }
  async disableAccount(id:string) { this.id(id);const r=await this.database.query('UPDATE monitored_accounts SET enabled=false,updated_at=now() WHERE id=$1 RETURNING *',[id]);if(!r.rowCount)throw new NotFoundException('Monitor not found');return r.rows[0]; }
  async terms() { return (await this.database.query(`SELECT t.*,count(p.shortcode)::integer AS matched_posts FROM monitored_terms t LEFT JOIN term_posts p ON p.term_id=t.id GROUP BY t.id ORDER BY t.term`)).rows; }
  async saveTerm(raw:unknown) {
    const v=monitoringInput(raw,true);
    const termUrl=v.kind==='hashtag'?`https://www.instagram.com/explore/tags/${encodeURIComponent(v.term!.slice(1))}/`:`https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(v.term!)}`;
    const r=await this.database.query(`INSERT INTO monitored_terms(id,term,normalized_term,enabled,interval_seconds,item_limit,scope,url,search_type) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT(normalized_term) DO UPDATE SET term=EXCLUDED.term,enabled=EXCLUDED.enabled,interval_seconds=EXCLUDED.interval_seconds,
      item_limit=EXCLUDED.item_limit,scope=EXCLUDED.scope,url=EXCLUDED.url,search_type=EXCLUDED.search_type,next_run_at=now(),updated_at=now() RETURNING *`,[randomUUID(),v.term,v.normalized,v.enabled,v.interval,v.limit,v.kind==='hashtag'?'hashtag_and_captions':'keyword_search_and_captions',termUrl,v.kind]);
    if(v.enabled)await this.database.query(`INSERT INTO term_posts(term_id,shortcode,matched_text,first_seen,last_seen)
      SELECT $1,shortcode,caption,now(),now() FROM media WHERE normalized_caption IS NOT NULL AND
       (($3='keyword' AND strpos(normalized_caption,$2)>0) OR ($3='hashtag' AND EXISTS(SELECT 1 FROM post_hashtags h WHERE h.shortcode=media.shortcode AND h.hashtag=substring($2 FROM 2))))
      ON CONFLICT(term_id,shortcode) DO NOTHING`,[r.rows[0].id,v.normalized,v.kind]);
    this.log.info({event:'term_monitor_saved',monitorId:r.rows[0].id},'term_monitor_saved');return r.rows[0];
  }
  async disableTerm(id:string) { this.id(id);const r=await this.database.query('UPDATE monitored_terms SET enabled=false,updated_at=now() WHERE id=$1 RETURNING *',[id]);if(!r.rowCount)throw new NotFoundException('Term not found');return r.rows[0]; }
  async hashtags() { return (await this.terms()).filter(t=>t.search_type==='hashtag'); }
  async saveHashtag(raw:unknown) {
    const data=raw as Record<string,unknown>;
    return this.saveTerm({...data,term:data?.hashtag??data?.term,kind:'hashtag'});
  }
  async accountPosts(id:string,rawLimit?:string) {
    this.id(id);const limit=this.resultLimit(rawLimit);
    return (await this.database.query(`SELECT p.*,m.caption,m.metrics,a.id AS monitor_id,a.username AS monitored_profile,a.url AS profile_url
      FROM captured_posts p JOIN post_sources s USING(shortcode) JOIN monitored_accounts a ON a.id=s.monitor_account_id
      LEFT JOIN media m USING(shortcode) WHERE a.id=$1 AND p.geographic_status<>'excluded' ORDER BY s.last_seen DESC LIMIT $2`,[id,limit])).rows;
  }
  async monitorComments(kind:'profile'|'term',id:string,rawLimit?:string,rawOffset?:string) {
    this.id(id);const limit=this.resultLimit(rawLimit);const offset=rawOffset===undefined?0:Number(rawOffset);
    if(!Number.isSafeInteger(offset)||offset<0)throw new BadRequestException('Invalid offset');
    const monitor=(await this.database.query(kind==='profile'?'SELECT id,username AS name,url FROM monitored_accounts WHERE id=$1':'SELECT id,term AS name,url,search_type FROM monitored_terms WHERE id=$1',[id])).rows[0];
    if(!monitor)throw new NotFoundException('Monitor not found');
    const filter=kind==='profile'?`EXISTS(SELECT 1 FROM post_sources s WHERE s.shortcode=c.shortcode AND s.monitor_account_id=$1)`:
      `(EXISTS(SELECT 1 FROM post_sources s WHERE s.shortcode=c.shortcode AND s.term_id=$1) OR EXISTS(SELECT 1 FROM term_posts t WHERE t.shortcode=c.shortcode AND t.term_id=$1))`;
    const items=(await this.database.query(`SELECT c.*,c.url AS comment_url,COALESCE(a.username,c.username) AS author_username,
      COALESCE(a.url,c.profile_url) AS author_url,a.instagram_id AS author_instagram_id,a.full_name AS author_name,
      a.is_verified AS author_verified,p.url AS post_url,m.caption AS post_caption,m.metrics AS post_metrics,
      p.geographic_status,p.country_code FROM comments c JOIN captured_posts p USING(shortcode)
      LEFT JOIN accounts a ON a.id=c.author_id LEFT JOIN media m USING(shortcode)
      WHERE NOT c.is_placeholder AND p.geographic_status<>'excluded' AND ${filter}
      ORDER BY c.created_at DESC NULLS LAST,c.id LIMIT $2 OFFSET $3`,[id,limit+1,offset])).rows;
    return {monitor:{...monitor,type:kind==='profile'?'profile':monitor.search_type},items:items.slice(0,limit),nextOffset:items.length>limit?offset+limit:null};
  }
  private resultLimit(raw?:string) {const limit=raw===undefined?100:Number(raw);if(!Number.isSafeInteger(limit)||limit<1||limit>1000)throw new BadRequestException('Invalid limit');return limit;}
  async termPosts(id:string,rawLimit?:string) {
    this.id(id);const limit=rawLimit===undefined?100:Number(rawLimit);
    if(!Number.isSafeInteger(limit)||limit<1||limit>1000)throw new BadRequestException('Invalid limit');
    return(await this.database.query(`WITH matches AS (
      SELECT shortcode,first_seen,last_seen,'caption' AS match_type FROM term_posts WHERE term_id=$1
      UNION ALL SELECT shortcode,first_seen,last_seen,'search' FROM post_sources WHERE term_id=$1
    ), grouped AS (SELECT shortcode,min(first_seen) AS first_seen,max(last_seen) AS last_seen,array_agg(DISTINCT match_type) AS match_types FROM matches GROUP BY shortcode)
    SELECT g.*,t.id AS term_id,t.term,t.url AS term_url,c.url,c.type,m.owner_id,m.metrics,p.matched_text
    FROM grouped g JOIN captured_posts c USING(shortcode) JOIN monitored_terms t ON t.id=$1
    LEFT JOIN media m USING(shortcode) LEFT JOIN term_posts p ON p.shortcode=g.shortcode AND p.term_id=t.id
    WHERE c.geographic_status<>'excluded' ORDER BY g.last_seen DESC LIMIT $2`,[id,limit])).rows;
  }
  async feed() { return(await this.database.query('SELECT * FROM feed_monitor WHERE id=true')).rows[0]||null; }
  async saveFeed(raw:unknown) { const v=monitoringInput(raw);return(await this.database.query(`INSERT INTO feed_monitor(id,enabled,interval_seconds,item_limit) VALUES(true,$1,$2,$3)
    ON CONFLICT(id) DO UPDATE SET enabled=EXCLUDED.enabled,interval_seconds=EXCLUDED.interval_seconds,item_limit=EXCLUDED.item_limit,next_run_at=now() RETURNING *`,[v.enabled,v.interval,v.limit])).rows[0]; }
  private id(value:string) { if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))throw new BadRequestException('Invalid monitor ID'); }
}
