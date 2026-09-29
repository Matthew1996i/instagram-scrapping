// Run inside the API image while its normal worker is stopped.
// Writes only a summary; browser cookies and credentials never enter the report.
const fs = require('node:fs/promises');
require('/app/node_modules/reflect-metadata');
const { DatabaseService } = require('/app/dist/database.service');
const { InstagramService } = require('/app/dist/instagram.service');
const { NestLogger } = require('/app/dist/logging');
require('/app/node_modules/@nestjs/common').Logger.overrideLogger(new NestLogger());

async function main() {
  const db = new DatabaseService();
  const instagram = new InstagramService(db);
  const report = { checkedAt: new Date().toISOString(), feed: [], analyses: [] };
  try {
    await db.onModuleInit();
    const feed = await instagram.feed('5');
    report.feed = feed.links;
    report.authentication = instagram.sessionStatus().state;
    console.log(JSON.stringify({ event: 'live_feed', authentication: report.authentication, posts: feed.links }));
    if (feed.links.length < 5) throw new Error('fewer_than_five_feed_posts');
    const post = feed.links[0];
    const result = await instagram.analyze(post.shortcode, post.type, '20');
    const stored = await db.mediaSnapshot(post.shortcode);
    const summary = {
      shortcode: post.shortcode, url: post.url,
      author: stored?.author?.username ?? null,
      metrics: stored?.metrics ?? null,
      storedComments: stored?.comments?.length ?? 0,
      storedLikes: stored?.likes?.length ?? 0,
      storedAssets: stored?.assets?.length ?? 0,
      metricsSnapshots: stored?.metricsHistory?.length ?? 0,
      commentsCoverage: result.comments.coverage,
      repliesCoverage: result.comments.repliesCoverage,
      likesCoverage: result.likes.coverage,
      // A small display sample is enough to demonstrate actual captured content.
      comments: result.comments.comments.slice(0, 3).map(c => ({ username: c.username, text: c.text, parentId: c.parentId })),
    };
    report.analyses.push(summary);
    report.success = report.authentication === 'authenticated' && !!stored;
    console.log(JSON.stringify({ event: 'live_analysis', ...summary }));
    await fs.writeFile('/app/data/live-data-proof.json', JSON.stringify(report, null, 2), { mode: 0o600 });
    if (!report.success) process.exitCode = 1;
  } catch (error) {
    const body = typeof error?.getResponse === 'function' ? error.getResponse() : {};
    report.success = false;
    report.reason = body?.reason || body?.code || (/^[a-z_]+$/.test(error?.message || '') ? error.message : 'live_verification_failed');
    console.error(JSON.stringify({ event: 'live_verification_failed', reason: report.reason }));
    await fs.writeFile('/app/data/live-data-proof.json', JSON.stringify(report, null, 2), { mode: 0o600 });
    process.exitCode = 1;
  } finally {
    await instagram.onModuleDestroy();
    await db.onModuleDestroy();
    await db.onApplicationShutdown();
  }
}
main().catch(() => { console.error('live_verification_cleanup_failed'); process.exitCode = 1; });
