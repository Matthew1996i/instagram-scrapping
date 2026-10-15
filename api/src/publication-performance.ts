import type { Document } from 'mongodb';
import type { ReadDatabaseService } from './read-database.service';
import type { AudienceRange } from './profile-audience';
import { postSummaryProjection, summaryMedia } from './profile-summary';
const known = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
export const performanceRows = (posts: Document[], range: AudienceRange) => posts.flatMap(post => {
  const media = post.publishedSnapshot?.media ?? post.media ?? post.preview;
  const published = Date.parse(media?.publishedAt || '');
  if (!Number.isFinite(published) || published < range.from.valueOf() || published > range.to.valueOf()) return [];
  const history = (post.metricsHistory ?? []).filter((entry: Document) => {
    const at = Date.parse(entry.fetchedAt); return at >= range.from.valueOf() && at <= range.to.valueOf();
  }).sort((a: Document, b: Document) => Date.parse(a.fetchedAt) - Date.parse(b.fetchedAt));
  const snapshot = history.at(-1);
  const fetched = Date.parse(media?.fetchedAt || post.lastSeen || '');
  const metrics = snapshot?.metrics ?? (fetched >= range.from.valueOf() && fetched <= range.to.valueOf() ? media?.metrics : undefined);
  const likes = known(metrics?.likeCount), comments = known(metrics?.commentCount);
  return [{ shortcode: post.shortcode, type: post.type, url: post.url, media: summaryMedia(media),
    measuredAt: snapshot?.fetchedAt ?? (metrics ? media?.fetchedAt || post.lastSeen : null),
    likes, comments, views: known(metrics?.viewCount ?? metrics?.playCount), shares: known(metrics?.shareCount), saves: known(metrics?.saveCount), reposts: known(metrics?.repostCount), plays: known(metrics?.playCount),
    interactions: likes !== null && comments !== null ? likes + comments : null,
    history: history.map((entry: Document) => ({ at: entry.fetchedAt, likes: known(entry.metrics?.likeCount), comments: known(entry.metrics?.commentCount), views: known(entry.metrics?.viewCount), plays: known(entry.metrics?.playCount), shares: known(entry.metrics?.shareCount), saves: known(entry.metrics?.saveCount), reposts: known(entry.metrics?.repostCount) })),
  }];
});
export const publicationPerformance = async (database: ReadDatabaseService, username: string | string[], range: AudienceRange, allTime = false) => {
  const posts = await database.collection('posts').aggregate([
    { $match: { sourceKeys: { $in: (Array.isArray(username) ? username : [username]).map(value => `profile:${value}`) }, isDeleted: { $ne: true } } },
    { $set: { published: { $convert: { input: { $ifNull: ['$publishedSnapshot.media.publishedAt', { $ifNull: ['$media.publishedAt', '$preview.publishedAt'] }] }, to: 'date', onError: null, onNull: null } } } },
    { $match: { published: { $gte: range.from, $lte: range.to } } },
    { $project: { ...postSummaryProjection, 'media.fetchedAt': 1, 'publishedSnapshot.media.fetchedAt': 1, metricsHistory: 1 } },
  ]).toArray();
  const rows = performanceRows(posts, range);
  return allTime ? rows.filter(row => row.interactions !== null).sort((a, b) => b.interactions! - a.interactions! || a.shortcode.localeCompare(b.shortcode)).slice(0, 10)
    : rows.sort((a, b) => Date.parse(b.media?.publishedAt || '') - Date.parse(a.media?.publishedAt || ''));
};
