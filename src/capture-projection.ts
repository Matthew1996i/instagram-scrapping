import type { PoolClient } from 'pg';
import type { CaptureEvent } from './capture-journal';
import type { Account, CollectionCoverage, Comment, Media, Profile } from './instagram.types';

export const normalizeTerm = (text: string): string => text.normalize('NFKC').toLocaleLowerCase('pt-BR').replace(/\s+/gu, ' ').trim();

export async function upsertAccount(client: PoolClient, account: Account, at: string): Promise<string> {
  const username = account.username.toLowerCase();
  const fallback = `username:${username}`;
  let id = account.instagramId ? `ig:${account.instagramId}` : fallback;
  const known = await client.query('SELECT id FROM accounts WHERE username=$1 AND instagram_id IS NOT NULL ORDER BY last_seen DESC LIMIT 1', [username]);
  if (!account.instagramId && known.rowCount) id = known.rows[0].id;
  if (account.instagramId) {
    // Upgrade a previously observed username to its stable Instagram ID; foreign keys follow it.
    await client.query(`UPDATE accounts SET id=$1,instagram_id=$3 WHERE id=$2
      AND NOT EXISTS (SELECT 1 FROM accounts WHERE id=$1)`, [id, fallback, account.instagramId]);
  }
  await client.query(`INSERT INTO accounts(id,instagram_id,username,full_name,profile_picture_url,is_verified,is_private,first_seen,last_seen)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8) ON CONFLICT(id) DO UPDATE SET
    username=EXCLUDED.username,full_name=COALESCE(EXCLUDED.full_name,accounts.full_name),
    profile_picture_url=COALESCE(EXCLUDED.profile_picture_url,accounts.profile_picture_url),
    is_verified=COALESCE(EXCLUDED.is_verified,accounts.is_verified),is_private=COALESCE(EXCLUDED.is_private,accounts.is_private),
    first_seen=LEAST(accounts.first_seen,EXCLUDED.first_seen),last_seen=GREATEST(accounts.last_seen,EXCLUDED.last_seen)`,
  [id, account.instagramId, username, account.fullName, account.profilePictureUrl, account.isVerified, account.isPrivate, at]);
  if(id!==fallback)await client.query('SELECT merge_account_alias($1,$2)',[fallback,id]);
  await client.query('UPDATE monitored_accounts SET account_id=$1 WHERE username=$2', [id, username]);
  return id;
}

function usernameAccount(username: string): Account {
  return { instagramId: null, username, url: `https://www.instagram.com/${username.toLowerCase()}/`, fullName: null, profilePictureUrl: null, isPrivate: null, isVerified: null };
}

async function ensurePost(client: PoolClient, item: Profile['links'][number], source: string, at: string) {
  const profileId = source.startsWith('profile:') ? await upsertAccount(client,usernameAccount(source.slice(8)),at) : null;
  const monitorId = profileId ? (await client.query('SELECT id FROM monitored_accounts WHERE username=$1',[source.slice(8)])).rows[0]?.id : null;
  const termId = source.startsWith('term:') ? source.slice(5) : null;
  await client.query(`INSERT INTO captured_posts(shortcode,type,url,first_seen,last_seen) VALUES($1,$2,$3,$4,$4)
    ON CONFLICT(shortcode) DO UPDATE SET last_seen=GREATEST(captured_posts.last_seen,EXCLUDED.last_seen),
    first_seen=LEAST(captured_posts.first_seen,EXCLUDED.first_seen),
    type=CASE WHEN EXCLUDED.type='reel' THEN 'reel' ELSE captured_posts.type END,
    url=CASE WHEN EXCLUDED.type='reel' THEN EXCLUDED.url ELSE captured_posts.url END`, [item.shortcode, item.type, item.url, at]);
  await client.query(`INSERT INTO post_sources(shortcode,source,first_seen,last_seen,profile_account_id,monitor_account_id,term_id) VALUES($1,$2,$3,$3,$4,$5,$6)
    ON CONFLICT(shortcode,source) DO UPDATE SET last_seen=GREATEST(post_sources.last_seen,EXCLUDED.last_seen),
    first_seen=LEAST(post_sources.first_seen,EXCLUDED.first_seen),
    profile_account_id=COALESCE(EXCLUDED.profile_account_id,post_sources.profile_account_id),
    monitor_account_id=COALESCE(EXCLUDED.monitor_account_id,post_sources.monitor_account_id),term_id=COALESCE(EXCLUDED.term_id,post_sources.term_id)`,
  [item.shortcode, source, at,profileId,monitorId,termId]);
}

async function coverage(client: PoolClient, shortcode: string, kind: string, value: CollectionCoverage | undefined, at: string) {
  if (!value) return;
  await client.query(`INSERT INTO collection_coverage(shortcode,kind,status,collected,next_cursor,reason,fetched_at)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(shortcode,kind) DO UPDATE SET status=EXCLUDED.status,
    collected=EXCLUDED.collected,next_cursor=EXCLUDED.next_cursor,reason=EXCLUDED.reason,fetched_at=EXCLUDED.fetched_at
    WHERE collection_coverage.fetched_at<=EXCLUDED.fetched_at`, [shortcode, kind, value.status, value.collected, value.nextCursor, value.reason, at]);
}

export async function projectCapture(client: PoolClient, event: CaptureEvent): Promise<void> {
  const at = event.capturedAt;
  if (event.kind === 'links' || event.kind === 'feed' || event.kind === 'profile') {
    const links: Profile['links'] = event.kind === 'profile' ? (event.payload as Profile).links : event.payload as Profile['links'];
    for (const item of links) {
      await ensurePost(client, item, event.source, at);
      if (event.kind === 'feed') await client.query(`INSERT INTO feed_items(shortcode,type,url,fetched_at) VALUES($1,$2,$3,$4)
        ON CONFLICT(shortcode) DO UPDATE SET fetched_at=GREATEST(feed_items.fetched_at,EXCLUDED.fetched_at)`, [item.shortcode,item.type,item.url,at]);
    }
    if (event.kind === 'profile') {
      const p = event.payload as Profile;
      const accountId = await upsertAccount(client, usernameAccount(p.username), at);
      await client.query(`INSERT INTO profiles(username,url,title,description,image_url,links,fetched_at,account_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(username) DO UPDATE SET url=EXCLUDED.url,title=EXCLUDED.title,
        description=EXCLUDED.description,image_url=EXCLUDED.image_url,links=EXCLUDED.links,fetched_at=EXCLUDED.fetched_at,account_id=EXCLUDED.account_id
        WHERE profiles.fetched_at<=EXCLUDED.fetched_at`,
      [p.username,`https://www.instagram.com/${p.username.toLowerCase()}/`,p.title,p.description,p.imageUrl,JSON.stringify(p.links),p.fetchedAt,accountId]);
      await client.query('INSERT INTO profile_posts(username,shortcode) SELECT $1,shortcode FROM post_sources WHERE profile_account_id=$2 ON CONFLICT DO NOTHING',[p.username,accountId]);
    }
    return;
  }
  if (event.kind === 'media') {
    const m = event.payload as Media;
    await ensurePost(client,m,event.source,at);
    const ownerId = m.owner ? await upsertAccount(client,m.owner,at) : null;
    if (m.location) await client.query(`INSERT INTO locations(id,name,latitude,longitude,country_code,country_source) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(id) DO UPDATE SET name=COALESCE(EXCLUDED.name,locations.name),
      latitude=COALESCE(EXCLUDED.latitude,locations.latitude),longitude=COALESCE(EXCLUDED.longitude,locations.longitude),
      country_code=COALESCE(EXCLUDED.country_code,locations.country_code),country_source=CASE WHEN EXCLUDED.country_code IS NOT NULL THEN EXCLUDED.country_source ELSE locations.country_source END`,
    [m.location.id,m.location.name,m.location.latitude,m.location.longitude,m.location.countryCode,m.location.countrySource||'unconfirmed']);
    await client.query(`INSERT INTO media(shortcode,type,url,title,description,image_url,video_url,published_at,fetched_at,
      media_id,caption,owner_id,location_id,metrics,accessibility_caption,comments_disabled,like_count_hidden,is_paid_partnership,normalized_caption)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
      ON CONFLICT(shortcode) DO UPDATE SET type=EXCLUDED.type,title=COALESCE(EXCLUDED.title,media.title),
      description=COALESCE(EXCLUDED.description,media.description),image_url=COALESCE(EXCLUDED.image_url,media.image_url),
      video_url=COALESCE(EXCLUDED.video_url,media.video_url),published_at=COALESCE(EXCLUDED.published_at,media.published_at),
      fetched_at=EXCLUDED.fetched_at,media_id=COALESCE(EXCLUDED.media_id,media.media_id),caption=COALESCE(EXCLUDED.caption,media.caption),
      owner_id=COALESCE(EXCLUDED.owner_id,media.owner_id),location_id=COALESCE(EXCLUDED.location_id,media.location_id),
      metrics=COALESCE(EXCLUDED.metrics,media.metrics),accessibility_caption=COALESCE(EXCLUDED.accessibility_caption,media.accessibility_caption),
      comments_disabled=COALESCE(EXCLUDED.comments_disabled,media.comments_disabled),like_count_hidden=COALESCE(EXCLUDED.like_count_hidden,media.like_count_hidden),
      is_paid_partnership=COALESCE(EXCLUDED.is_paid_partnership,media.is_paid_partnership),normalized_caption=COALESCE(EXCLUDED.normalized_caption,media.normalized_caption)
      WHERE media.fetched_at<=EXCLUDED.fetched_at`,
    [m.shortcode,m.type,m.url,m.title,m.description,m.imageUrl,m.videoUrl,m.publishedAt,m.fetchedAt,m.mediaId,m.caption,ownerId,
      m.location?.id,m.metrics?JSON.stringify(m.metrics):null,m.accessibilityCaption,m.commentsDisabled,m.likeCountHidden,m.isPaidPartnership,
      m.caption == null ? null : normalizeTerm(m.caption)]);
    await client.query(`UPDATE captured_posts p SET country_code=l.country_code,geography_checked_at=now(),
      geographic_status=CASE WHEN p.first_seen<g.applies_from OR NOT g.enabled THEN 'legacy'
       WHEN c.allow_collection THEN 'allowed' WHEN l.country_code IS NULL AND g.collect_unconfirmed THEN 'unconfirmed' ELSE 'excluded' END,
      geographic_reason=CASE WHEN p.first_seen<g.applies_from OR NOT g.enabled THEN 'captured_before_geographic_filter'
       WHEN c.allow_collection THEN 'country_allowed' WHEN l.country_code IS NULL THEN 'country_unconfirmed' ELSE 'country_not_allowed' END
      FROM media m LEFT JOIN locations l ON l.id=m.location_id LEFT JOIN countries c ON c.code=l.country_code
      CROSS JOIN geographic_settings g WHERE p.shortcode=$1 AND m.shortcode=p.shortcode`,[m.shortcode]);
    if (m.metrics) await client.query(`INSERT INTO media_metrics(event_id,shortcode,captured_at,like_count,comment_count,share_count,view_count,play_count,save_count,repost_count,last_seen)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$3) ON CONFLICT(event_id,shortcode) DO UPDATE SET
      captured_at=LEAST(media_metrics.captured_at,EXCLUDED.captured_at),last_seen=GREATEST(media_metrics.last_seen,EXCLUDED.last_seen)`,
    [event.id,m.shortcode,at,m.metrics.likeCount,m.metrics.commentCount,m.metrics.shareCount,m.metrics.viewCount,m.metrics.playCount,m.metrics.saveCount,m.metrics.repostCount]);
    for (const a of m.assets || []) await client.query(`INSERT INTO media_assets(shortcode,position,media_id,type,image_url,video_url,width,height,duration,accessibility_caption)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(shortcode,position) DO UPDATE SET media_id=EXCLUDED.media_id,
      type=EXCLUDED.type,image_url=EXCLUDED.image_url,video_url=EXCLUDED.video_url,width=EXCLUDED.width,height=EXCLUDED.height,
      duration=EXCLUDED.duration,accessibility_caption=EXCLUDED.accessibility_caption`,
    [m.shortcode,a.position,a.mediaId,a.type,a.imageUrl,a.videoUrl,a.width,a.height,a.duration,a.accessibilityCaption]);
    for (const tag of m.hashtags || []) {
      await client.query('INSERT INTO hashtags(name) VALUES($1) ON CONFLICT DO NOTHING',[tag]);
      await client.query('INSERT INTO post_hashtags(shortcode,hashtag) VALUES($1,$2) ON CONFLICT DO NOTHING',[m.shortcode,tag]);
    }
    for (const name of m.mentions || []) {
      const id = await upsertAccount(client,usernameAccount(name),at);
      await client.query('INSERT INTO post_mentions(shortcode,account_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[m.shortcode,id]);
    }
    if (m.caption) await client.query(`INSERT INTO term_posts(term_id,shortcode,matched_text,first_seen,last_seen)
      SELECT id,$1,$2,$3,$3 FROM monitored_terms WHERE enabled AND
       ((search_type='keyword' AND strpos($4,normalized_term)>0) OR (search_type='hashtag' AND EXISTS(SELECT 1 FROM post_hashtags h WHERE h.shortcode=$1 AND h.hashtag=substring(normalized_term FROM 2))))
      ON CONFLICT(term_id,shortcode) DO UPDATE SET matched_text=EXCLUDED.matched_text,last_seen=GREATEST(term_posts.last_seen,EXCLUDED.last_seen)`,
    [m.shortcode,m.caption,at,normalizeTerm(m.caption)]);
    return;
  }
  if (event.kind === 'comments' || event.kind === 'likes') {
    const payload = event.payload as { shortcode: string; comments?: Comment[]; users?: Account[]; coverage?: CollectionCoverage; repliesCoverage?: CollectionCoverage };
    const shortcode = payload.shortcode || event.source.replace(/^media:/,'');
    await ensurePost(client,{shortcode,type:'post',url:`https://www.instagram.com/p/${shortcode}/`},event.source,at);
    if (event.kind === 'comments') {
      const comments = Array.isArray(event.payload) ? event.payload as Comment[] : payload.comments || [];
      for (const c of comments) {
        const author = c.author || (c.username ? usernameAccount(c.username) : null);
        const authorId = author ? await upsertAccount(client,author,at) : null;
        if (c.parentId) await client.query(`INSERT INTO comments(id,shortcode,username,text,like_count,is_placeholder)
          VALUES($1,$2,'','',NULL,true) ON CONFLICT(id) DO NOTHING`,[c.parentId,shortcode]);
        await client.query(`INSERT INTO comments(id,shortcode,username,text,created_at,like_count,fetched_at,author_id,parent_id,reply_count,is_placeholder)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false) ON CONFLICT(id) DO UPDATE SET username=EXCLUDED.username,text=EXCLUDED.text,
          created_at=EXCLUDED.created_at,like_count=EXCLUDED.like_count,fetched_at=EXCLUDED.fetched_at,author_id=EXCLUDED.author_id,
          parent_id=EXCLUDED.parent_id,reply_count=EXCLUDED.reply_count,is_placeholder=false WHERE comments.fetched_at<=EXCLUDED.fetched_at OR comments.is_placeholder`,
        [c.id,shortcode,c.username,c.text,c.createdAt,c.likeCount,at,authorId,c.parentId,c.replyCount]);
      }
      await coverage(client,shortcode,'replies',payload.repliesCoverage,at);
    } else {
      for (const user of payload.users || []) {
        const id = await upsertAccount(client,user,at);
        await client.query(`INSERT INTO post_likes(shortcode,account_id,first_seen,last_seen) VALUES($1,$2,$3,$3)
          ON CONFLICT(shortcode,account_id) DO UPDATE SET last_seen=GREATEST(post_likes.last_seen,EXCLUDED.last_seen),
          first_seen=LEAST(post_likes.first_seen,EXCLUDED.first_seen)`,[shortcode,id,at]);
      }
    }
    await coverage(client,shortcode,event.kind,payload.coverage,at);
  }
}
