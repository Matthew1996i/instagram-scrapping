import { BadRequestException } from '@nestjs/common';
import type { Collection, Document } from 'mongodb';
import type { ProfilePostRecord } from './mongoose-models';
import { postSummaryProjection, summaryMedia } from './profile-summary';
import { publicationVisible } from './publication-readiness';

type Reader = { collection<T extends Document = Document>(name: string): Collection<T> };
export type PostPageOptions = { page: number; limit: number; type: 'all' | 'post' | 'reel' };
export function postPageOptions(page = '1', limit = '20', type = 'all'): PostPageOptions {
  const result = { page: Number(page), limit: Number(limit), type };
  if (!Number.isSafeInteger(result.page) || result.page < 1 || result.page > 10000 ||
      !Number.isSafeInteger(result.limit) || result.limit < 1 || result.limit > 100 ||
      !['all', 'post', 'reel'].includes(type)) throw new BadRequestException('Invalid publication page');
  return result as PostPageOptions;
}

export async function profilePostPage(database: Reader, username: string, options: PostPageOptions) {
  const visible = { sourceKeys: `profile:${username}`, $or: [
    { 'mappingCheckpoint.status': 'complete' }, { publishedSnapshot: { $type: 'object' } },
    { collectionFinalizedAt: { $type: 'string', $ne: '' } },
  ] };
  const postsCollection = database.collection('posts');
  const [posts, counts] = await Promise.all([
    postsCollection.aggregate<ProfilePostRecord>([
      { $match: { ...visible, ...(options.type === 'all' ? {} : { type: options.type }) } },
      { $project: postSummaryProjection },
      { $set: { sortPublishedAt: { $ifNull: ['$publishedSnapshot.media.publishedAt', {
        $ifNull: ['$media.publishedAt', { $ifNull: ['$preview.publishedAt', '$firstSeen'] }] }] } } },
      { $sort: { sortPublishedAt: -1, _id: 1 } },
      { $skip: (options.page - 1) * options.limit }, { $limit: options.limit },
    ]).toArray(),
    postsCollection.aggregate<{ _id: string; count: number }>([
      { $match: visible }, { $group: { _id: '$type', count: { $sum: 1 } } },
    ]).toArray(),
  ]);
  const postCounts = { all: counts.reduce((total, row) => total + row.count, 0),
    post: counts.find(row => row._id === 'post')?.count ?? 0,
    reel: counts.find(row => row._id === 'reel')?.count ?? 0 };
  const total = postCounts[options.type];
  const comments = posts.length ? await database.collection('comments').aggregate<{ _id: string; count: number }>([
    { $match: { shortcode: { $in: posts.map(post => post.shortcode) }, isPlaceholder: false } },
    { $group: { _id: '$shortcode', count: { $sum: 1 } } },
  ]).toArray() : [];
  const commentCounts = new Map(comments.map(row => [row._id, row.count]));
  return { postCounts, pagination: { ...options, total, totalPages: Math.max(1, Math.ceil(total / options.limit)),
    hasNext: options.page * options.limit < total }, posts: posts.map(post => ({
    shortcode: post.shortcode, type: post.type, url: post.url, firstSeen: post.firstSeen,
    lastSeen: post.lastSeen, media: summaryMedia(post.publishedSnapshot?.media ?? post.media), coverage: null,
    isDeleted: post.isDeleted === true, deletedAt: post.deletedAt ?? null,
    preview: post.media?.imageUrl || post.publishedSnapshot?.media?.imageUrl ? null : summaryMedia(post.preview),
    collectedCommentCount: commentCounts.get(post.shortcode) ?? 0, readyForDisplay: publicationVisible(post),
    collectionComplete: post.coverage?.comments?.status === 'complete' && post.coverage?.replies?.status === 'complete',
  })) };
}
