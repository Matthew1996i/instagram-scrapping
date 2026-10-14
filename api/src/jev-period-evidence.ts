import type { ReadDatabaseService } from './read-database.service';
import { audiencePipeline, profileAudience, audienceTimezone, type AudienceRange } from './profile-audience';
import { visibleMetricFilter } from './profile-metrics';
import { cellMatch, type AudienceCell } from './audience-cell';

export async function periodEvidence(database: ReadDatabaseService, username: string, range: AudienceRange, cell?: AudienceCell, suppliedFacts?: Awaited<ReturnType<typeof profileAudience>>) {
  const pipeline = audiencePipeline(username, range).slice(0, 5);
  if (cell) pipeline.push(cellMatch(cell));
  const [comments, metrics, profile, facts, posts] = await Promise.all([
    database.collection('comments').aggregate([...pipeline,
      { $lookup: { from: 'posts', localField: 'shortcode', foreignField: '_id', as: 'context',
        pipeline: [{ $project: { 'media.caption': 1, 'preview.caption': 1 } }] } },
      { $lookup: { from: 'comments', localField: 'parentId', foreignField: '_id', as: 'parent',
        pipeline: [{ $match: { isDeleted: { $ne: true } } },
          { $project: { text: 1 } }] } },
      { $sort: { eventAt: 1, _id: 1 } },
      { $project: { _id: 1, shortcode: 1, text: 1, eventAt: 1, 'parent.text': 1,
        'context.media.caption': 1, 'context.preview.caption': 1 } },
    ]).toArray(),
    cell ? Promise.resolve([]) : database.collection('profile_metric_history').aggregate([
      { $match: visibleMetricFilter(username) }, { $set: { at: { $convert: { input: '$capturedAt', to: 'date', onError: null, onNull: null } } } },
      { $match: { at: { $gte: range.from, $lte: range.to } } },
      { $project: { _id: 0, capturedAt: 1, followers: 1, following: 1, posts: 1 } },
    ]).toArray(),
    database.models.analyses.findOne({ _id: `instagram:${username}` }, { 'answers.niche': 1, 'answers.subniche': 1 }).lean(),
    cell ? Promise.resolve(null) : suppliedFacts ?? profileAudience(database, username, range),
    cell ? Promise.resolve([]) : database.collection('posts').aggregate([
      { $match: { sourceKeys: `profile:${username}`, isDeleted: { $ne: true } } },
      { $set: { at: { $convert: { input: { $ifNull: ['$media.publishedAt', '$preview.publishedAt'] }, to: 'date', onError: null, onNull: null } } } },
      { $match: { at: { $gte: range.from, $lte: range.to } } },
      { $project: { _id: 0, shortcode: 1, type: 1, at: 1, 'media.caption': 1, 'preview.caption': 1 } },
    ]).toArray(),
  ]);
  return { comments, metrics, posts, profileContext: profile?.answers, facts };
}
