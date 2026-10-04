import 'dotenv/config';
import { DatabaseService } from '../src/database.service';

async function main() {
  const database = new DatabaseService();
  try {
    await database.onModuleInit();
    const posts = await database.collection('posts').find({ 'coverage.comments.status': 'complete',
      'coverage.replies.status': 'complete' }, { projection: { shortcode: 1 } }).toArray();
    let complete = 0;
    for (const post of posts) if (await database.finalizeStoredPost(String(post.shortcode))) complete++;
    const profiles = await database.collection('registered_profiles').find({ enabled: true },
      { projection: { username: 1 } }).toArray();
    for (const profile of profiles) await database.updateProfileMappingCheckpoint(String(profile.username));
    console.log(JSON.stringify({ event: 'mapping_checkpoints_reconciled', checked: posts.length, complete }));
  } finally { await database.onModuleDestroy(); await database.onApplicationShutdown(); }
}
void main().catch(() => { console.error('mapping_checkpoint_reconciliation_failed'); process.exitCode = 1; });
