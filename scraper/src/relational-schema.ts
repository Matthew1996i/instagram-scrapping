// Additive migration: preserve captured rows, backfill parent keys, then enforce relationships.
export const RELATIONAL_SCHEMA = `
ALTER TABLE capture_events ADD COLUMN IF NOT EXISTS content_hash text;
ALTER TABLE capture_events ADD COLUMN IF NOT EXISTS first_captured_at timestamptz;
UPDATE capture_events SET first_captured_at=captured_at WHERE first_captured_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS capture_events_content_unique ON capture_events(kind,source,content_hash);
CREATE TABLE IF NOT EXISTS accounts (
  id text PRIMARY KEY, instagram_id text, username text NOT NULL,
  full_name text, profile_picture_url text, is_verified boolean, is_private boolean,
  first_seen timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS accounts_username_idx ON accounts(username);
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS url text
 GENERATED ALWAYS AS ('https://www.instagram.com/' || lower(username) || '/') STORED;
CREATE UNIQUE INDEX IF NOT EXISTS accounts_instagram_id_idx ON accounts(instagram_id) WHERE instagram_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS locations (id text PRIMARY KEY, name text, latitude double precision, longitude double precision);
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS account_id text REFERENCES accounts(id) ON UPDATE CASCADE;
ALTER TABLE media ADD COLUMN IF NOT EXISTS media_id text;
ALTER TABLE media ADD COLUMN IF NOT EXISTS caption text;
ALTER TABLE media ADD COLUMN IF NOT EXISTS owner_id text REFERENCES accounts(id) ON UPDATE CASCADE;
ALTER TABLE media ADD COLUMN IF NOT EXISTS location_id text REFERENCES locations(id);
ALTER TABLE media ADD COLUMN IF NOT EXISTS metrics jsonb;
ALTER TABLE media ADD COLUMN IF NOT EXISTS accessibility_caption text;
ALTER TABLE media ADD COLUMN IF NOT EXISTS comments_disabled boolean;
ALTER TABLE media ADD COLUMN IF NOT EXISTS like_count_hidden boolean;
ALTER TABLE media ADD COLUMN IF NOT EXISTS is_paid_partnership boolean;
ALTER TABLE comments ALTER COLUMN like_count DROP NOT NULL;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS author_id text REFERENCES accounts(id) ON UPDATE CASCADE;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS parent_id text;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS post_url text
 GENERATED ALWAYS AS ('https://www.instagram.com/p/' || shortcode || '/') STORED;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS profile_url text
 GENERATED ALWAYS AS (CASE WHEN username ~ '^[A-Za-z0-9._]{1,30}$'
 THEN 'https://www.instagram.com/' || lower(username) || '/' ELSE NULL END) STORED;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS url text
 GENERATED ALWAYS AS (CASE WHEN id ~ '^[A-Za-z0-9_-]+$' AND (parent_id IS NULL OR parent_id ~ '^[A-Za-z0-9_-]+$')
 THEN 'https://www.instagram.com/p/' || shortcode || '/c/' || COALESCE(parent_id,id) || '/'
   || CASE WHEN parent_id IS NOT NULL THEN 'r/' || id || '/' ELSE '' END
 ELSE NULL END) STORED;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS reply_count bigint;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS is_placeholder boolean NOT NULL DEFAULT false;
ALTER TABLE comments ALTER COLUMN like_count TYPE bigint;
CREATE UNIQUE INDEX IF NOT EXISTS comments_id_shortcode_idx ON comments(id,shortcode);
CREATE TABLE IF NOT EXISTS media_assets (
  shortcode text NOT NULL REFERENCES captured_posts(shortcode), position integer NOT NULL,
  media_id text, type text NOT NULL, image_url text, video_url text, width integer, height integer,
  duration double precision, accessibility_caption text, PRIMARY KEY(shortcode,position)
);
CREATE TABLE IF NOT EXISTS post_likes (
  shortcode text NOT NULL REFERENCES captured_posts(shortcode), account_id text NOT NULL REFERENCES accounts(id) ON UPDATE CASCADE,
  first_seen timestamptz NOT NULL, last_seen timestamptz NOT NULL, PRIMARY KEY(shortcode,account_id)
);
CREATE INDEX IF NOT EXISTS post_likes_account_idx ON post_likes(account_id);
CREATE TABLE IF NOT EXISTS media_metrics (
  event_id uuid NOT NULL REFERENCES capture_events(id), shortcode text NOT NULL REFERENCES captured_posts(shortcode),
  captured_at timestamptz NOT NULL, like_count bigint, comment_count bigint, share_count bigint,
  view_count bigint, play_count bigint, save_count bigint, repost_count bigint, PRIMARY KEY(event_id,shortcode)
);
ALTER TABLE media_metrics ADD COLUMN IF NOT EXISTS repost_count bigint;
ALTER TABLE media_metrics ADD COLUMN IF NOT EXISTS last_seen timestamptz;
UPDATE media_metrics SET last_seen=captured_at WHERE last_seen IS NULL;
CREATE INDEX IF NOT EXISTS media_metrics_history_idx ON media_metrics(shortcode,captured_at DESC);
CREATE TABLE IF NOT EXISTS hashtags (name text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS post_hashtags (
  shortcode text NOT NULL REFERENCES captured_posts(shortcode), hashtag text NOT NULL REFERENCES hashtags(name),
  PRIMARY KEY(shortcode,hashtag)
);
CREATE TABLE IF NOT EXISTS post_mentions (
  shortcode text NOT NULL REFERENCES captured_posts(shortcode), account_id text NOT NULL REFERENCES accounts(id) ON UPDATE CASCADE,
  PRIMARY KEY(shortcode,account_id)
);
CREATE TABLE IF NOT EXISTS profile_posts (
  username text NOT NULL REFERENCES profiles(username), shortcode text NOT NULL REFERENCES captured_posts(shortcode),
  PRIMARY KEY(username,shortcode)
);
CREATE TABLE IF NOT EXISTS collection_coverage (
  shortcode text NOT NULL REFERENCES captured_posts(shortcode), kind text NOT NULL,
  status text NOT NULL CHECK (status IN ('complete','partial','unavailable')),
  collected integer NOT NULL, next_cursor text, reason text, fetched_at timestamptz NOT NULL,
  PRIMARY KEY(shortcode,kind)
);
CREATE TABLE IF NOT EXISTS monitored_accounts (
  id uuid PRIMARY KEY, username text NOT NULL UNIQUE, account_id text REFERENCES accounts(id) ON UPDATE CASCADE,
  enabled boolean NOT NULL DEFAULT true, interval_seconds integer NOT NULL CHECK (interval_seconds>=60),
  item_limit integer NOT NULL CHECK (item_limit BETWEEN 1 AND 200),
  next_run_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS monitored_terms (
  id uuid PRIMARY KEY, term text NOT NULL, normalized_term text NOT NULL UNIQUE,
  enabled boolean NOT NULL DEFAULT true, scope text NOT NULL DEFAULT 'captured_captions' CHECK(scope='captured_captions'),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE monitored_accounts ADD COLUMN IF NOT EXISTS url text
 GENERATED ALWAYS AS ('https://www.instagram.com/' || lower(username) || '/') STORED;
UPDATE profiles SET url='https://www.instagram.com/' || lower(username) || '/'
 WHERE url IS DISTINCT FROM 'https://www.instagram.com/' || lower(username) || '/';
CREATE TABLE IF NOT EXISTS feed_monitor (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT true,
 interval_seconds integer NOT NULL CHECK(interval_seconds>=60),item_limit integer NOT NULL CHECK(item_limit BETWEEN 1 AND 200),
 next_run_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE monitored_terms ADD COLUMN IF NOT EXISTS url text;
UPDATE monitored_terms SET url='https://www.instagram.com/explore/search/keyword/?q=' ||
 regexp_replace(encode(convert_to(term,'UTF8'),'hex'), '(..)', '%\\1', 'g') WHERE url IS NULL;
ALTER TABLE monitored_terms ALTER COLUMN url SET NOT NULL;
CREATE TABLE IF NOT EXISTS term_posts (
  term_id uuid NOT NULL REFERENCES monitored_terms(id), shortcode text NOT NULL REFERENCES captured_posts(shortcode),
  matched_text text NOT NULL, first_seen timestamptz NOT NULL, last_seen timestamptz NOT NULL, PRIMARY KEY(term_id,shortcode)
);
ALTER TABLE media ADD COLUMN IF NOT EXISTS normalized_caption text;
ALTER TABLE monitored_terms ADD COLUMN IF NOT EXISTS interval_seconds integer NOT NULL DEFAULT 3600;
ALTER TABLE monitored_terms ADD COLUMN IF NOT EXISTS search_type text NOT NULL DEFAULT 'keyword' CHECK(search_type IN ('keyword','hashtag'));
ALTER TABLE monitored_terms ADD COLUMN IF NOT EXISTS item_limit integer NOT NULL DEFAULT 50;
ALTER TABLE monitored_terms ADD COLUMN IF NOT EXISTS next_run_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE monitored_terms ADD COLUMN IF NOT EXISTS last_scanned_at timestamptz;
ALTER TABLE monitored_terms ADD COLUMN IF NOT EXISTS last_search_status text;
ALTER TABLE monitored_terms ADD COLUMN IF NOT EXISTS last_search_error text;
ALTER TABLE monitored_terms DROP CONSTRAINT IF EXISTS monitored_terms_scope_check;
ALTER TABLE monitored_terms ADD CONSTRAINT monitored_terms_scope_check CHECK(scope IN ('captured_captions','keyword_search_and_captions','hashtag_and_captions'));
ALTER TABLE collection_jobs ADD COLUMN IF NOT EXISTS request_id text;
ALTER TABLE collection_jobs DROP CONSTRAINT IF EXISTS collection_jobs_kind_check;
ALTER TABLE collection_jobs ADD CONSTRAINT collection_jobs_kind_check CHECK(kind IN ('profile','feed','post','reel','comments','likes','term'));

INSERT INTO captured_posts(shortcode,type,url,first_seen,last_seen)
 SELECT shortcode,type,url,fetched_at,fetched_at FROM media ON CONFLICT(shortcode) DO NOTHING;
INSERT INTO captured_posts(shortcode,type,url,first_seen,last_seen)
 SELECT shortcode,type,url,fetched_at,fetched_at FROM feed_items ON CONFLICT(shortcode) DO NOTHING;
INSERT INTO captured_posts(shortcode,type,url,first_seen,last_seen)
 SELECT shortcode,'post','https://www.instagram.com/p/'||shortcode||'/',min(fetched_at),max(fetched_at)
 FROM comments GROUP BY shortcode ON CONFLICT(shortcode) DO NOTHING;
INSERT INTO accounts(id,username)
 SELECT 'username:'||lower(observed.username),lower(observed.username) FROM
 (SELECT username FROM profiles UNION SELECT username FROM comments WHERE username<>'') observed
 WHERE NOT EXISTS(SELECT 1 FROM accounts a WHERE a.username=lower(observed.username))
 ON CONFLICT(id) DO NOTHING;
UPDATE profiles p SET account_id=(SELECT a.id FROM accounts a WHERE a.username=lower(p.username)
 ORDER BY (a.instagram_id IS NOT NULL) DESC,a.last_seen DESC LIMIT 1) WHERE account_id IS NULL;
UPDATE comments c SET author_id=(SELECT a.id FROM accounts a WHERE a.username=lower(c.username)
 ORDER BY (a.instagram_id IS NOT NULL) DESC,a.last_seen DESC LIMIT 1) WHERE author_id IS NULL AND c.username<>'';
INSERT INTO accounts(id,username)
 SELECT 'username:'||lower(observed.username),lower(observed.username) FROM
 (SELECT username FROM monitored_accounts UNION SELECT substring(source FROM 9) AS username
 FROM post_sources WHERE source ~ '^profile:[A-Za-z0-9._]{1,30}$') observed
 WHERE NOT EXISTS(SELECT 1 FROM accounts a WHERE a.username=lower(observed.username))
 ON CONFLICT(id) DO NOTHING;
UPDATE monitored_accounts m SET account_id=(SELECT a.id FROM accounts a WHERE a.username=lower(m.username)
 ORDER BY (a.instagram_id IS NOT NULL) DESC,a.last_seen DESC LIMIT 1) WHERE m.account_id IS NULL;
ALTER TABLE monitored_accounts ALTER COLUMN account_id SET NOT NULL;
ALTER TABLE profiles ALTER COLUMN account_id SET NOT NULL;
ALTER TABLE post_sources ADD COLUMN IF NOT EXISTS source_type text GENERATED ALWAYS AS (split_part(source,':',1)) STORED;
ALTER TABLE post_sources ADD COLUMN IF NOT EXISTS profile_account_id text REFERENCES accounts(id) ON UPDATE CASCADE;
ALTER TABLE post_sources ADD COLUMN IF NOT EXISTS monitor_account_id uuid REFERENCES monitored_accounts(id);
ALTER TABLE post_sources ADD COLUMN IF NOT EXISTS term_id uuid REFERENCES monitored_terms(id);
UPDATE post_sources s SET profile_account_id=(SELECT a.id FROM accounts a WHERE a.username=lower(substring(s.source FROM 9))
 ORDER BY (a.instagram_id IS NOT NULL) DESC,a.last_seen DESC LIMIT 1) WHERE source_type='profile' AND profile_account_id IS NULL;
UPDATE post_sources s SET monitor_account_id=m.id FROM monitored_accounts m
 WHERE s.source='profile:'||m.username AND s.monitor_account_id IS NULL;
UPDATE post_sources s SET term_id=t.id FROM monitored_terms t WHERE s.source='term:'||t.id::text AND s.term_id IS NULL;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='post_source_origin_fk_check' AND conrelid='post_sources'::regclass) THEN
  ALTER TABLE post_sources ADD CONSTRAINT post_source_origin_fk_check CHECK
   (source_type IN ('feed','media') OR (source_type='profile' AND profile_account_id IS NOT NULL) OR (source_type='term' AND term_id IS NOT NULL));
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='media_post_fk' AND conrelid='media'::regclass) THEN
  ALTER TABLE media ADD CONSTRAINT media_post_fk FOREIGN KEY(shortcode) REFERENCES captured_posts(shortcode);
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='comments_post_fk' AND conrelid='comments'::regclass) THEN
  ALTER TABLE comments ADD CONSTRAINT comments_post_fk FOREIGN KEY(shortcode) REFERENCES captured_posts(shortcode);
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='comments_parent_fk' AND conrelid='comments'::regclass) THEN
  ALTER TABLE comments ADD CONSTRAINT comments_parent_fk FOREIGN KEY(parent_id,shortcode) REFERENCES comments(id,shortcode) DEFERRABLE INITIALLY DEFERRED;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='feed_post_fk' AND conrelid='feed_items'::regclass) THEN
  ALTER TABLE feed_items ADD CONSTRAINT feed_post_fk FOREIGN KEY(shortcode) REFERENCES captured_posts(shortcode);
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS media_owner_idx ON media(owner_id);
CREATE INDEX IF NOT EXISTS comments_author_idx ON comments(author_id);
CREATE INDEX IF NOT EXISTS comments_parent_idx ON comments(parent_id);
CREATE OR REPLACE FUNCTION merge_account_alias(alias_id text,canonical_id text) RETURNS void LANGUAGE plpgsql AS $merge$
BEGIN
 IF alias_id=canonical_id THEN RETURN; END IF;
 PERFORM id FROM accounts WHERE id IN (alias_id,canonical_id) ORDER BY id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM accounts WHERE id=alias_id AND instagram_id IS NULL)
   OR NOT EXISTS(SELECT 1 FROM accounts WHERE id=canonical_id AND instagram_id IS NOT NULL) THEN RETURN; END IF;
 UPDATE accounts a SET full_name=COALESCE(a.full_name,b.full_name),profile_picture_url=COALESCE(a.profile_picture_url,b.profile_picture_url),
   is_verified=COALESCE(a.is_verified,b.is_verified),is_private=COALESCE(a.is_private,b.is_private),
   first_seen=LEAST(a.first_seen,b.first_seen),last_seen=GREATEST(a.last_seen,b.last_seen)
   FROM accounts b WHERE a.id=canonical_id AND b.id=alias_id;
 INSERT INTO post_likes(shortcode,account_id,first_seen,last_seen)
   SELECT shortcode,canonical_id,first_seen,last_seen FROM post_likes WHERE account_id=alias_id
   ON CONFLICT(shortcode,account_id) DO UPDATE SET first_seen=LEAST(post_likes.first_seen,EXCLUDED.first_seen),last_seen=GREATEST(post_likes.last_seen,EXCLUDED.last_seen);
 DELETE FROM post_likes WHERE account_id=alias_id;
 INSERT INTO post_mentions(shortcode,account_id) SELECT shortcode,canonical_id FROM post_mentions WHERE account_id=alias_id ON CONFLICT DO NOTHING;
 DELETE FROM post_mentions WHERE account_id=alias_id;
 UPDATE profiles SET account_id=canonical_id WHERE account_id=alias_id;
 UPDATE comments SET author_id=canonical_id WHERE author_id=alias_id;
 UPDATE media SET owner_id=canonical_id WHERE owner_id=alias_id;
 UPDATE monitored_accounts SET account_id=canonical_id WHERE account_id=alias_id;
 UPDATE post_sources SET profile_account_id=canonical_id WHERE profile_account_id=alias_id;
 DELETE FROM accounts WHERE id=alias_id;
END $merge$;
DO $dedupe$ DECLARE pair record; BEGIN
 FOR pair IN SELECT a.id AS alias_id,min(b.id) AS canonical_id FROM accounts a JOIN accounts b ON b.username=a.username AND b.instagram_id IS NOT NULL
   WHERE a.instagram_id IS NULL GROUP BY a.id HAVING count(b.id)=1
 LOOP PERFORM merge_account_alias(pair.alias_id,pair.canonical_id); END LOOP;
END $dedupe$;
INSERT INTO profile_posts(username,shortcode)
 SELECT p.username,s.shortcode FROM profiles p JOIN post_sources s ON s.profile_account_id=p.account_id ON CONFLICT DO NOTHING;
CREATE OR REPLACE VIEW monitored_hashtags AS
 SELECT id,substring(term FROM 2) AS hashtag,term,url,enabled,interval_seconds,item_limit,last_scanned_at,last_search_status,last_search_error
 FROM monitored_terms WHERE search_type='hashtag';
`;
