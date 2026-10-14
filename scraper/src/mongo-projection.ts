import type { Db } from 'mongodb';
import type { CaptureEvent } from './capture-journal';
import type { Account, CollectionCoverage, Comment, CommentsResult, Media, Profile } from './instagram.types';
import { countryCatalog, locateCountry } from './geography';
import { normalizeTerm } from './normalize-term';
import type { RelationshipCapture } from './social-graph';
import { KeyedTasks } from './keyed-tasks';
import { captureHash } from './capture-deduplication';
import { publicationReady, type PublishedSnapshot } from './publication-readiness';

const postTasks = new KeyedTasks();
const accountTasks = new KeyedTasks();

type Source = { key: string; firstSeen: string; lastSeen: string };
type Row = { _id: string; [key: string]: any };
type Post = {
  _id: string; shortcode: string; type: 'post' | 'reel'; url: string;
  firstSeen: string; lastSeen: string; sourceKeys: string[]; sources: Source[];
  geographicStatus: string; countryCode: string | null; geographicReason: string | null;
  media?: Media; coverage?: Record<string, CollectionCoverage & { fetchedAt: string }>;
  preview?: Profile['links'][number]['preview'];
  collectionRequestedAt?: string;
  collectionFinalizedAt?: string;
  publishedSnapshot?: PublishedSnapshot;
  refreshRequestedAt?: string | null;
  collectionFailedAt?: string;
  metricsHistory?: Array<{ fetchedAt: string; metrics: Media['metrics'] }>;
  termMatches?: Array<{ id: string; matchedText: string; firstSeen: string; lastSeen: string }>;
};

const now = () => new Date().toISOString();
const earliest = (a: string | undefined, b: string) => !a || a > b ? b : a;
const latest = (a: string | undefined, b: string) => !a || a < b ? b : a;
const keyForAccount = (a: Account) => a.instagramId ? `ig:${a.instagramId}` : `username:${a.username.toLowerCase()}`;

export function previewChanged(previous: Post['preview'], current: Post['preview']): boolean {
  if (!previous || !current) return false;
  if (previous.caption != null && current.caption != null && previous.caption !== current.caption) return true;
  if (previous.publishedAt != null && current.publishedAt != null && previous.publishedAt !== current.publishedAt) return true;
  const keys: Array<keyof NonNullable<NonNullable<Post['preview']>['metrics']>> = [
    'likeCount', 'commentCount', 'shareCount', 'repostCount', 'viewCount', 'playCount', 'saveCount',
  ];
  return keys.some(key => current.metrics?.[key] != null &&
    previous.metrics?.[key] !== current.metrics[key]);
}

export function linksToRefresh(links: Profile['links'], existing: Array<Pick<Post, '_id' | 'type' | 'sourceKeys' | 'preview'>>,
  source: string): Profile['links'] {
  const known = new Map(existing.map(post => [post._id, post]));
  return links.filter(link => {
    const post = known.get(link.shortcode);
    return !post || !post.sourceKeys?.includes(source) || post.type !== link.type ||
      !post.preview && !!link.preview || previewChanged(post.preview, link.preview);
  });
}

export function missingCommentFilter(result: Pick<CommentsResult, 'shortcode' | 'comments' | 'coverage' | 'repliesCoverage' | 'finalSnapshot'>,
  expectedCount?: number | null) {
  if (!result.finalSnapshot || result.coverage.status !== 'complete') return null;
  if (expectedCount != null && new Set(result.comments.map(comment => comment.id)).size < expectedCount) return null;
  return { shortcode: result.shortcode, isPlaceholder: false, isDeleted: { $ne: true },
    _id: { $nin: result.comments.map(comment => comment.id) },
    ...(result.repliesCoverage.status !== 'complete' ? { parentId: null } : {}) };
}

export function storedCommentFields(comment: Comment) {
  return { id: comment.id, username: comment.username, author: comment.author,
    text: comment.text, createdAt: comment.createdAt, url: comment.url,
    postUrl: comment.postUrl, profileUrl: comment.profileUrl,
    likeCount: comment.likeCount, parentId: comment.parentId, replyCount: comment.replyCount };
}

export function preserveProfileDiscovery(current: Profile, previous?: Partial<Profile> | null): Profile {
  const text = (value: unknown, fallback: string | null | undefined) =>
    typeof value === 'string' && value.trim() ? value : fallback;
  const url = (value: unknown, fallback: string | null | undefined) => {
    try { const parsed = new URL(String(value));
      return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? String(value) : fallback;
    } catch { return fallback; }
  };
  current = { ...current,
    instagramId: current.instagramId ?? previous?.instagramId,
    profileMappedAt: current.profileMappedAt ?? previous?.profileMappedAt,
    title: text(current.title, previous?.title) ?? null,
    description: text(current.description, previous?.description) ?? null,
    biography: text(current.biography, previous?.biography),
    externalUrl: url(current.externalUrl, previous?.externalUrl),
    fullName: text(current.fullName, previous?.fullName),
    imageUrl: url(current.imageUrl, previous?.imageUrl) ?? null,
    category: text(current.category, previous?.category),
    isPrivate: current.isPrivate ?? previous?.isPrivate,
    isVerified: current.isVerified ?? previous?.isVerified,
    counts: {
      followers: current.counts?.followers ?? previous?.counts?.followers ?? null,
      following: current.counts?.following ?? previous?.counts?.following ?? null,
      posts: current.counts?.posts ?? previous?.counts?.posts ?? null,
    },
  };
  const oldCount = previous?.discoveredCount ?? previous?.links?.length ?? 0;
  const newCount = current.discoveredCount ?? current.links.length;
  if (current.discoveryComplete || oldCount <= newCount) return current;
  return { ...current, links: previous?.links ?? current.links, discoveredCount: oldCount,
    discoveryComplete: previous?.discoveryComplete ?? false };
}

export function upsertAccount(db: Db, account: Account, at: string): Promise<string> {
  return accountTasks.run(keyForAccount(account), () => upsertAccountUnlocked(db, account, at));
}

async function upsertAccountUnlocked(db: Db, account: Account, at: string): Promise<string> {
  const key = keyForAccount(account);
  const coll = db.collection<Row>('accounts');
  const before = await coll.findOne({ _id: key });
  await coll.updateOne({ _id: key }, { $set: {
    instagramId: account.instagramId ?? before?.instagramId ?? null,
    username: account.username.toLowerCase(),
    url: account.url,
    fullName: account.fullName ?? before?.fullName ?? null,
    profilePictureUrl: account.profilePictureUrl ?? before?.profilePictureUrl ?? null,
    isVerified: account.isVerified ?? before?.isVerified ?? null,
    isPrivate: account.isPrivate ?? before?.isPrivate ?? null,
    firstSeen: earliest(before?.firstSeen, at), lastSeen: latest(before?.lastSeen, at),
  } }, { upsert: true });
  await db.collection('monitors').updateOne({ kind: 'profile', username: account.username.toLowerCase() },
    { $set: { instagram_id: account.instagramId } });
  return key;
}

async function ensurePost(db: Db, item: Profile['links'][number], source: string, at: string): Promise<Post> {
  const coll = db.collection<Post>('posts');
  const before = await coll.findOne({ _id: item.shortcode });
  const sources = [...(before?.sources ?? [])];
  const existing = sources.find(s => s.key === source);
  if (existing) { existing.firstSeen = earliest(existing.firstSeen, at); existing.lastSeen = latest(existing.lastSeen, at); }
  else sources.push({ key: source, firstSeen: at, lastSeen: at });
  const post: Post = {
    _id: item.shortcode, shortcode: item.shortcode,
    type: item.type === 'reel' || before?.type === 'reel' ? 'reel' : 'post',
    url: item.type === 'reel' || !before ? item.url : before.url,
    firstSeen: earliest(before?.firstSeen, at), lastSeen: latest(before?.lastSeen, at),
    sourceKeys: [...new Set(sources.map(s => s.key))], sources,
    geographicStatus: before?.geographicStatus ?? 'pending',
    countryCode: before?.countryCode ?? null, geographicReason: before?.geographicReason ?? null,
    ...(before?.media ? { media: before.media } : {}),
    ...(item.preview || before?.preview ? { preview: item.preview ?? before?.preview } : {}),
    ...(before?.coverage ? { coverage: before.coverage } : {}),
    ...(before?.metricsHistory ? { metricsHistory: before.metricsHistory } : {}),
    ...(before?.collectionRequestedAt ? { collectionRequestedAt: before.collectionRequestedAt } : {}),
    ...(before?.collectionFinalizedAt ? { collectionFinalizedAt: before.collectionFinalizedAt } : {}),
    ...((before?.refreshRequestedAt || before?.collectionFinalizedAt && previewChanged(before.preview, item.preview))
      ? { refreshRequestedAt: before?.refreshRequestedAt ?? at } : {}),
    ...(before?.collectionFailedAt ? { collectionFailedAt: before.collectionFailedAt } : {}),
    ...(before?.termMatches ? { termMatches: before.termMatches } : {}),
  };
  // Queue finalization can happen while a timeline preview is being stored.
  // Update only discovery fields so it cannot erase comments or completion state.
  await coll.updateOne({ _id: item.shortcode }, { $set: {
    shortcode: post.shortcode, type: post.type, url: post.url,
    firstSeen: post.firstSeen, lastSeen: post.lastSeen, sourceKeys: post.sourceKeys, sources: post.sources,
    ...(item.preview ? { preview: item.preview } : {}),
    ...(before?.collectionFinalizedAt && previewChanged(before.preview, item.preview)
      ? { refreshRequestedAt: before.refreshRequestedAt ?? at } : {}),
  }, $setOnInsert: { geographicStatus: 'pending', countryCode: null, geographicReason: null } }, { upsert: true });
  if (!existing) await db.collection('comments').updateMany({ shortcode: item.shortcode },
    { $addToSet: { sourceKeys: source } });
  return post;
}

async function saveCoverage(db: Db, shortcode: string, kind: string, value: CollectionCoverage | undefined, at: string) {
  if (!value) return;
  const coll = db.collection<Post>('posts');
  const post = await coll.findOne({ _id: shortcode });
  const coverage = { ...post?.coverage };
  if (!coverage[kind] || coverage[kind].fetchedAt <= at) coverage[kind] = { ...value, fetchedAt: at };
  await coll.updateOne({ _id: shortcode }, { $set: { coverage } });
}

function geography(media: Media, firstSeen: string, policy: { enabled: boolean; collectUnconfirmed: boolean;
  appliesFrom: string; allowedCountries: string[] }) {
  const loc = media.location;
  const country = loc ? locateCountry(loc.latitude, loc.longitude, loc.countryCode) : { countryCode: null };
  const countryCode = country.countryCode;
  if (!policy.enabled || firstSeen < policy.appliesFrom)
    return { geographicStatus: 'legacy', countryCode, geographicReason: 'captured_before_geographic_filter' };
  if (countryCode && policy.allowedCountries.includes(countryCode))
    return { geographicStatus: 'allowed', countryCode, geographicReason: 'country_allowed' };
  if (!countryCode && policy.collectUnconfirmed)
    return { geographicStatus: 'unconfirmed', countryCode: null, geographicReason: 'country_unconfirmed' };
  return { geographicStatus: 'excluded', countryCode, geographicReason: countryCode ? 'country_not_allowed' : 'country_unconfirmed' };
}

export function projectCapture(db: Db, event: CaptureEvent): Promise<void> {
  if (['media', 'comments', 'likes'].includes(event.kind)) {
    const shortcode = (event.payload as { shortcode?: string }).shortcode ?? event.source.replace(/^media:/, '');
    return postTasks.run(shortcode, () => projectCaptureUnlocked(db, event));
  }
  return projectCaptureUnlocked(db, event);
}

async function projectCaptureUnlocked(db: Db, event: CaptureEvent): Promise<void> {
  const at = event.capturedAt;
  // Retain the last complete version before a refresh modifies media or coverage.
  if (event.kind === 'media' || event.kind === 'comments') {
    const shortcode = (event.payload as { shortcode: string }).shortcode;
    const posts = db.collection<Post>('posts');
    const previous = await posts.findOne({ _id: shortcode });
    const count = previous?.coverage?.comments?.collected ?? 0;
    if (previous?.collectionFinalizedAt && !previous.publishedSnapshot && publicationReady(previous, count))
      await posts.updateOne({ _id: shortcode, publishedSnapshot: { $exists: false } }, { $set: {
        publishedSnapshot: { media: previous.media!, coverage: previous.coverage!,
          collectedCommentCount: count, publishedAt: previous.collectionFinalizedAt },
      } });
  }
  if (event.kind === 'relationship') {
    const capture = event.payload as RelationshipCapture;
    const profile = capture.username.toLowerCase();
    const accountOps = [];
    const edgeOps = [];
    const seen = new Set<string>();
    const members: Array<{ accountKey: string; username: string }> = [];
    for (const account of capture.accounts) {
      const key = keyForAccount(account);
      if (seen.has(key)) continue;
      seen.add(key);
      members.push({ accountKey: key, username: account.username.toLowerCase() });
      accountOps.push({ updateOne: { filter: { _id: key }, update: {
        $set: { instagramId: account.instagramId, username: account.username.toLowerCase(),
          url: account.url, fullName: account.fullName, profilePictureUrl: account.profilePictureUrl,
          isVerified: account.isVerified, isPrivate: account.isPrivate, lastSeen: at },
        $setOnInsert: { firstSeen: at },
      }, upsert: true } });
      edgeOps.push({ updateOne: { filter: { _id: `${profile}:${capture.direction}:${account.username.toLowerCase()}` }, update: {
        $set: { profile, direction: capture.direction, accountKey: key,
          username: account.username.toLowerCase(), lastSeen: at },
        $setOnInsert: { firstSeen: at },
      }, upsert: true } });
    }
    if (accountOps.length) await db.collection<Row>('accounts').bulkWrite(accountOps);
    if (edgeOps.length) await db.collection<Row>('social_edges').bulkWrite(edgeOps);
    if (capture.complete) await db.collection<Row>('social_edges').deleteMany({ profile,
      direction: capture.direction, lastSeen: { $lt: at } });
    await db.collection<Row>('social_snapshot_history').updateOne({ _id: event.id }, {
      $setOnInsert: { profile, direction: capture.direction, reportedCount: capture.reportedCount,
        observedCount: seen.size, complete: capture.complete, status: capture.status,
        capturedAt: at, members },
    }, { upsert: true });
    await db.collection<Row>('social_snapshots').updateOne({ _id: `${profile}:${capture.direction}` }, {
      $set: { profile, direction: capture.direction, reportedCount: capture.reportedCount,
        observedCount: seen.size, complete: capture.complete, status: capture.status,
        capturedAt: at },
    }, { upsert: true });
    return;
  }
  if (event.kind === 'links' || event.kind === 'feed' || event.kind === 'profile') {
    const profile = event.kind === 'profile' ? event.payload as Profile : undefined;
    const links = profile?.links ?? event.payload as Profile['links'];
    let changed = links;
    if (event.source.startsWith('profile:') && links.length) {
      const known = await db.collection<Post>('posts').find({ _id: { $in: links.map(link => link.shortcode) } },
        { projection: { _id: 1, type: 1, sourceKeys: 1, preview: 1 } }).toArray();
      changed = linksToRefresh(links, known, event.source);
    }
    for (const link of changed)
      await postTasks.run(link.shortcode, () => ensurePost(db, link, event.source, at));
    if (profile) {
      const key = profile.username.toLowerCase();
      await upsertAccount(db, { instagramId: null, username: key, url: profile.url,
        fullName: profile.fullName ?? null, profilePictureUrl: profile.imageUrl,
        isVerified: profile.isVerified ?? null, isPrivate: profile.isPrivate ?? null }, at);
      const coll = db.collection<Row>('profiles');
      const existing = await coll.findOne({ _id: key });
      if (!existing || existing.fetchedAt <= profile.fetchedAt) {
        const persisted = preserveProfileDiscovery(profile, existing as Profile | null);
        await coll.replaceOne({ _id: key }, { _id: key, ...persisted, username: key }, { upsert: true });
      }
    }
    return;
  }
  if (event.kind === 'media') {
    const media = event.payload as Media;
    const post = await ensurePost(db, media, event.source, at);
    if (media.owner) await upsertAccount(db, media.owner, at);
    const coll = db.collection<Post>('posts');
    const policy = await db.collection<Row>('settings').findOne({ _id: 'geography' });
    const geo = geography(media, post.firstSeen, {
      enabled: policy?.enabled ?? true, collectUnconfirmed: policy?.collectUnconfirmed ?? true,
      appliesFrom: policy?.appliesFrom ?? now(),
      allowedCountries: policy?.allowedCountries ?? ['BR', 'US'],
    });
    const previous = post.media;
    const next = !previous || previous.fetchedAt <= media.fetchedAt ? { ...previous, ...media } : previous;
    const metricsHistory = [...(post.metricsHistory ?? [])];
    if (media.metrics && !metricsHistory.some(entry => entry.fetchedAt === media.fetchedAt)) {
      metricsHistory.push({ fetchedAt: media.fetchedAt, metrics: media.metrics });
      metricsHistory.sort((a, b) => a.fetchedAt.localeCompare(b.fetchedAt));
    }
    await coll.updateOne({ _id: media.shortcode }, { $set: { media: next, metricsHistory: metricsHistory.slice(-100), ...geo } });
    if (post.geographicStatus !== geo.geographicStatus || post.countryCode !== geo.countryCode)
      await db.collection('comments').updateMany({ shortcode: media.shortcode },
        { $set: { geographicStatus: geo.geographicStatus, countryCode: geo.countryCode } });
    const terms = await db.collection<Row>('monitors').find({ kind: 'term', enabled: true }).toArray();
    const caption = normalizeTerm(media.caption ?? '');
    const matches = [...(post.termMatches ?? [])];
    for (const term of terms) {
      const hit = term.search_type === 'hashtag'
        ? (media.hashtags ?? []).includes(String(term.normalized_term).slice(1))
        : caption.includes(String(term.normalized_term));
      if (!hit) continue;
      const existing = matches.find(m => m.id === term.id);
      if (existing) { existing.lastSeen = latest(existing.lastSeen, at); existing.firstSeen = earliest(existing.firstSeen, at); }
      else {
        matches.push({ id: term.id, matchedText: media.caption ?? '', firstSeen: at, lastSeen: at });
        await db.collection<Row>('monitors').updateOne({ _id: term._id }, { $inc: { matched_posts: 1 } });
        await db.collection('comments').updateMany({ shortcode: media.shortcode },
          { $addToSet: { sourceKeys: `term:${term.id}` } });
      }
    }
    if (matches.length) await coll.updateOne({ _id: media.shortcode }, { $set: { termMatches: matches } });
    return;
  }
  if (event.kind === 'comments' || event.kind === 'likes') {
    const payload = event.payload as { shortcode: string; comments?: Comment[]; users?: Account[];
      coverage?: CollectionCoverage; repliesCoverage?: CollectionCoverage; finalSnapshot?: boolean };
    const shortcode = payload.shortcode || event.source.replace(/^media:/, '');
    const post = await ensurePost(db, { shortcode, type: 'post', url: `https://www.instagram.com/p/${shortcode}/` }, event.source, at);
    if (event.kind === 'comments') {
      const comments = Array.isArray(event.payload) ? event.payload as Comment[] : payload.comments ?? [];
      for (const comment of comments) {
        const coll = db.collection<Row>('comments');
        const existing = await coll.findOne({ _id: comment.id });
        const sourceKeys = [...new Set([...post.sourceKeys, ...(post.termMatches ?? []).map(t => `term:${t.id}`)])];
        if (existing && !existing.isDeleted && !existing.isPlaceholder &&
            captureHash(storedCommentFields(existing as unknown as Comment)) === captureHash(storedCommentFields(comment)) &&
            captureHash(existing.sourceKeys ?? []) === captureHash(sourceKeys) &&
            existing.geographicStatus === post.geographicStatus && existing.countryCode === post.countryCode) continue;
        if (comment.author) await upsertAccount(db, comment.author, at);
        if (!existing || existing.fetchedAt <= at)
          await coll.updateOne({ _id: comment.id }, { $set: {
            shortcode, ...storedCommentFields(comment),
            fetchedAt: at, lastSeen: at,
            sourceKeys,
            geographicStatus: post.geographicStatus, countryCode: post.countryCode,
            authorId: comment.author ? keyForAccount(comment.author) : null,
            isPlaceholder: false, isDeleted: false, deletedAt: null,
          }, $setOnInsert: { firstSeen: at } }, { upsert: true });
      }
      // A paginated or unavailable response cannot prove that a comment vanished.
      if (payload.coverage && payload.repliesCoverage) {
        const removal = missingCommentFilter({ shortcode, comments, coverage: payload.coverage,
          repliesCoverage: payload.repliesCoverage, finalSnapshot: payload.finalSnapshot }, post.media?.metrics?.commentCount);
        if (removal) await db.collection<Row>('comments').updateMany(removal,
          { $set: { isDeleted: true, deletedAt: at } });
      }
      await saveCoverage(db, shortcode, 'replies', payload.repliesCoverage, at);
    } else {
      for (const user of payload.users ?? []) {
        const accountId = await upsertAccount(db, user, at);
        const key = `${shortcode}:${accountId}`;
        const coll = db.collection<Row>('likes');
        const before = await coll.findOne({ _id: key });
        await coll.updateOne({ _id: key }, { $set: { shortcode, accountId, account: user,
          firstSeen: earliest(before?.firstSeen, at), lastSeen: latest(before?.lastSeen, at) } }, { upsert: true });
      }
    }
    await saveCoverage(db, shortcode, event.kind, payload.coverage, at);
  }
}

export async function ensureMongoIndexes(db: Db): Promise<void> {
  // Remove indexes created by the first local MongoDB prototype with field names
  // that do not match persisted snake_case job/monitor fields.
  for (const [collection, index] of [
    ['jobs', 'dedupeKey_1'], ['jobs', 'state_1_availableAt_1'],
    ['monitors', 'enabled_1_nextRunAt_1'],
  ]) {
    const existing = await db.collection(collection).listIndexes().toArray().catch(() => []);
    if (existing.some(item => item.name === index)) await db.collection(collection).dropIndex(index);
  }
  await Promise.all([
    db.collection('posts').createIndex({ sourceKeys: 1, lastSeen: -1 }),
    db.collection('posts').createIndex({ 'termMatches.id': 1, lastSeen: -1 }),
    db.collection('posts').createIndex({ collectionRequestedAt: 1, firstSeen: 1 }),
    db.collection('comments').createIndex({ shortcode: 1, createdAt: -1 }),
    db.collection('comments').createIndex({ sourceKeys: 1, createdAt: -1 }),
    db.collection('jobs').createIndex({ state: 1, available_at: 1, priority: 1 }),
    db.collection('jobs').createIndex({ dedupe_key: 1 }, { unique: true, partialFilterExpression: { state: { $in: ['queued', 'running'] } } }),
    db.collection('jobs').createIndex({ target: 1, kind: 1, updated_at: -1 }),
    db.collection('monitors').createIndex({ enabled: 1, next_run_at: 1 }),
    db.collection('capture_receipts').createIndex({ kind: 1, source: 1, hash: 1 }, { unique: true }),
    db.collection('capture_receipts').createIndex({ lastCapturedAt: -1 }),
    db.collection('social_edges').createIndex({ profile: 1, direction: 1, username: 1 }),
    db.collection('social_edges').createIndex({ profile: 1, direction: 1, accountKey: 1 }),
    db.collection('social_snapshot_history').createIndex({ profile: 1, direction: 1, capturedAt: -1 }),
    db.collection('profile_metric_history').createIndex({ username: 1, capturedAt: -1 }),
    db.collection('registered_profiles').createIndex({ enabled: 1, next_run_at: 1 }),
  ]);
  await db.collection<Row>('settings').updateOne({ _id: 'geography' }, { $setOnInsert: {
    enabled: true, collectUnconfirmed: true, appliesFrom: now(),
    allowedCountries: countryCatalog.filter(c => ['BR', 'US'].includes(c.code)).map(c => c.code),
  } }, { upsert: true });
}
