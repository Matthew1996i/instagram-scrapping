import type { ScrapingEvent } from './scraping-events.service';
import type { MongoDatabaseService } from './database.mongo.service';
import type { MongoQueueService } from './queue.mongo.service';
import { positiveInteger } from './config';
import { publicationReady } from './publication-readiness';

export async function handleScrapingEvent(event: ScrapingEvent, database: MongoDatabaseService,
  queue: MongoQueueService) {
  if (event.type === 'profile.mapped') {
    await queue.enqueue('profile_posts', event.username, String(event.limit ?? 2000), undefined,
      event.username, event.messageId);
    await queue.enqueueInitialAnalysis(event.username);
  } else if (event.type === 'profile.refresh_requested' || event.type === 'metrics.requested') {
    // Metadata is refreshed by the dedicated metrics reader. Discovery must not repeat it.
    await queue.enqueue(event.type === 'metrics.requested' ? 'metrics' : 'profile_posts', event.username,
      String(event.limit ?? (event.type === 'metrics.requested' ? 50 : 2000)), undefined, event.username, event.messageId);
  } else if (event.type === 'posts.discovered') {
    const limit = Math.min(1000, positiveInteger(process.env.MONITOR_ENGAGEMENT_LIMIT, 1000, 'MONITOR_ENGAGEMENT_LIMIT'));
    for (const shortcode of event.shortcodes ?? []) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(shortcode)) continue;
      const post = await database.collection('posts').findOne({ _id: shortcode,
        sourceKeys: `profile:${event.username}` } as any);
      if (!post || post.isDeleted || post.collectionFinalizedAt && !post.refreshRequestedAt &&
        publicationReady(post as any, Number(post.coverage?.comments?.collected ?? 0))) continue;
      await queue.enqueue(post.media?.imageUrl ? 'comments' : post.type === 'reel' ? 'reel' : 'post',
        shortcode, String(limit), undefined, event.username, `${event.messageId}:${shortcode}`);
    }
  } else if (event.type === 'analysis.requested') {
    if (event.origin === 'initial') await queue.enqueueInitialAnalysis(event.username);
    else {
      const job = await queue.enqueue('analysis', event.username, undefined, 'manual', event.username, event.messageId);
      await database.collection('scraping_events').updateOne({ _id: event.messageId } as any,
        { $set: { jobId: job.id } });
    }
  } else if (event.type === 'comments.requested' && event.shortcode) {
    await queue.enqueue('comments', event.shortcode, String(event.limit ?? 1000), undefined,
      event.username, event.messageId);
  }
  queue.wake();
}
