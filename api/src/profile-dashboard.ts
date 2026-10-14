import type { Collection, Document } from 'mongodb';

type Reader = { collection<T extends Document = Document>(name: string): Collection<T> };
const metricNames = ['likeCount', 'commentCount', 'shareCount', 'viewCount'] as const;
export type DashboardTotals = { publications: number; complete: number; paired: number; interactions: number;
  likeCount: number; commentCount: number; shareCount: number; viewCount: number;
  likeCountKnown: number; commentCountKnown: number; shareCountKnown: number; viewCountKnown: number };
export type ProfileDashboard = { totals: DashboardTotals | null;
  types: Array<{ _id: string; count: number }> };

export function dashboardPipeline(username: string): Document[] {
  const known = (field: string) => ({ $and: [{ $isNumber: `$${field}` }, { $gte: [`$${field}`, 0] }] });
  return [
    { $match: { sourceKeys: `profile:${username}`, isDeleted: { $ne: true }, $or: [
      { 'mappingCheckpoint.status': 'complete' }, { publishedSnapshot: { $type: 'object' } },
      { collectionFinalizedAt: { $type: 'string', $ne: '' } },
    ] } },
    { $project: { shortcode: 1, type: 1, coverage: 1, fallbackMetrics: '$preview.metrics', media: { $ifNull: ['$publishedSnapshot.media', {
      $ifNull: ['$media', '$preview'] }] } } },
    { $set: { metrics: { $ifNull: ['$media.metrics', '$fallbackMetrics'] } } },
    { $set: Object.fromEntries(metricNames.map(field => [field, field === 'viewCount'
      ? { $ifNull: ['$metrics.viewCount', '$metrics.playCount'] } : `$metrics.${field}`])) },
    { $set: Object.fromEntries(metricNames.map(field => [field, { $cond: [known(field), `$${field}`, null] }])) },
    { $set: { paired: { $and: [{ $ne: ['$likeCount', null] }, { $ne: ['$commentCount', null] }] } } },
    { $set: { interactions: { $cond: ['$paired', { $add: ['$likeCount', '$commentCount'] }, null] } } },
    { $facet: {
      totals: [{ $group: { _id: null, publications: { $sum: 1 },
        complete: { $sum: { $cond: [{ $and: [{ $eq: ['$coverage.comments.status', 'complete'] },
          { $eq: ['$coverage.replies.status', 'complete'] }] }, 1, 0] } },
        paired: { $sum: { $cond: ['$paired', 1, 0] } }, interactions: { $sum: '$interactions' },
        ...Object.fromEntries(metricNames.flatMap(field => [[field, { $sum: `$${field}` }],
          [`${field}Known`, { $sum: { $cond: [{ $ne: [`$${field}`, null] }, 1, 0] } }]])),
      } }],
      types: [{ $group: { _id: '$type', count: { $sum: 1 } } }],
    } },
  ];
}

export async function profileDashboard(database: Reader, username: string): Promise<ProfileDashboard> {
  const [result] = await database.collection('posts').aggregate<{
    totals: DashboardTotals[]; types: ProfileDashboard['types'];
  }>(dashboardPipeline(username)).toArray();
  return { totals: result?.totals[0] ?? null, types: result?.types ?? [] };
}
