import 'dotenv/config';
import { HttpException } from '@nestjs/common';
import { DatabaseService } from '../src/database.service';
import { InstagramService } from '../src/instagram.service';
import { validateShortcode } from '../src/config';

async function main() {
  const shortcode = validateShortcode(process.argv[2] || '');
  if (!process.env.MONGO_PASSWORD) throw new Error('local_database_unconfigured');
  process.env.MONGODB_URI = `mongodb://instagram:${encodeURIComponent(process.env.MONGO_PASSWORD)}@127.0.0.1:27017/instagram?authSource=admin`;
  process.env.MONGODB_DATABASE = 'instagram';
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.COLLECTION_ENABLED = 'false';
  // Separate device directory prevents a diagnostic from locking the dev server's browser.
  process.env.AUTOMATION_PROFILE_DIR = './data/browser-comments-probe';
  const database = new DatabaseService();
  const instagram = new InstagramService(database);
  try {
    await database.onModuleInit();
    await instagram.onModuleInit();
    const comments = database.collection('comments');
    const before = await comments.countDocuments({ shortcode, isPlaceholder: false, isDeleted: { $ne: true } });
    const result = await instagram.comments(shortcode, '20');
    const stored = await comments.countDocuments({ shortcode, isPlaceholder: false, isDeleted: { $ne: true } });
    const receipt = await database.collection('capture_receipts').findOne({ kind: 'comments', source: `media:${shortcode}` },
      { sort: { lastCapturedAt: -1 }, projection: { lastCapturedAt: 1 } });
    console.log(JSON.stringify({ event: 'browser_comments_verified', shortcode, before, stored,
      returned: result.comments.length, commentsStatus: result.coverage.status,
      repliesStatus: result.repliesCoverage.status, lastCapturedAt: receipt?.lastCapturedAt }));
  } finally {
    await instagram.onModuleDestroy();
    await database.onModuleDestroy();
    await database.onApplicationShutdown();
  }
}
void main().catch(error => {
  const body = error instanceof HttpException ? error.getResponse() as { reason?: string } : null;
  console.error(JSON.stringify({ event: 'browser_comments_test_failed', reason: body?.reason ||
    (error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'test_unavailable') }));
  process.exitCode = 1;
});
