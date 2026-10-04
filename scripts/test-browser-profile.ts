import 'dotenv/config';
import { DatabaseService } from '../src/database.service';
import { InstagramService } from '../src/instagram.service';
import { validateUsername } from '../src/config';
import { selectedLogin } from '../src/instagram-logins';

async function main() {
  const username = validateUsername(process.argv[2] || 'ipr__campinas');
  if (!process.env.MONGO_PASSWORD) throw new Error('local_database_unconfigured');
  process.env.MONGODB_URI = `mongodb://instagram:${encodeURIComponent(process.env.MONGO_PASSWORD)}@127.0.0.1:27017/instagram?authSource=admin`;
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.COLLECTION_ENABLED = 'false';
  const { options } = selectedLogin();
  process.env.EMAIL = options.email; process.env.SENHA = options.password;
  process.env.SESSION_FILE = options.sessionFile;
  process.env.AUTOMATION_PROFILE_DIR = `${options.profileDir}-profile-test`;
  const database = new DatabaseService(); const instagram = new InstagramService(database);
  try {
    await database.onModuleInit(); await instagram.onModuleInit();
    const result = await instagram.profile(username, '100');
    const checkpoint = await database.collection('profile_discovery_progress').findOne({ _id: username } as any);
    console.log(JSON.stringify({ event: 'browser_profile_verified', username, discovered: result.discoveredCount,
      reported: result.counts?.posts, complete: result.discoveryComplete, hasCursor: !!checkpoint?.cursor,
      biography: !!result.biography, image: !!result.imageUrl }));
  } finally {
    await instagram.onModuleDestroy(); await database.onModuleDestroy(); await database.onApplicationShutdown();
  }
}
void main().catch(error => { console.error(JSON.stringify({ event: 'browser_profile_test_failed', reason:
  error?.reason || error?.getResponse?.()?.reason || 'test_unavailable' })); process.exitCode = 1; });
