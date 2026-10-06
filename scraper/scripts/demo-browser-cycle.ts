import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { DatabaseService } from '../src/database.service';
import { InstagramService } from '../src/instagram.service';
import { InstagramSession } from '../src/instagram-session';
import { selectedLogin } from '../src/instagram-logins';
import { createLoginRequestGate } from '../src/login-request-gate';
import { validateUsername } from '../src/config';
import { publicationReady } from '../src/publication-readiness';

async function main() {
  const username = validateUsername(process.argv[2] || 'ipr__campinas');
  if (!process.env.MONGO_PASSWORD) throw new Error('local_database_unconfigured');
  process.env.MONGODB_URI = `mongodb://instagram:${encodeURIComponent(process.env.MONGO_PASSWORD)}@127.0.0.1:27017/instagram?authSource=admin`;
  process.env.REDIS_HOST = '127.0.0.1'; process.env.COLLECTION_ENABLED = 'false';
  const { options } = selectedLogin();
  const coordination = await createLoginRequestGate(options.sessionFile, options.email, process.env);
  const session = new InstagramSession({ ...options, headless: false, profileDir: './data/browser-cycle-demo' });
  session.setRequestGate(coordination.gate);
  const database = new DatabaseService(); const collector = new InstagramService(database);
  let position = 0; let total = 0;
  // Use the actual collection methods and session gate; keep each page visible long enough to inspect.
  (collector as any).withPage = (url: string, extract: any, observe: any) => session.run(url, async page => {
    await page.bringToFront();
    const show = async (message: string) => page.evaluate(message => {
      let banner = document.getElementById('collection-demo-progress');
      if (!banner) { banner = document.createElement('aside'); banner.id = 'collection-demo-progress';
        banner.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;background:#221a3e;color:white;padding:16px;border:1px solid #a892ff;border-radius:8px;font:16px system-ui;max-width:420px';
        document.body.appendChild(banner); }
      banner.textContent = message;
    }, message);
    await show(`Coletando postagem ${position}/${total}: mídia e comentários…`);
    const result = await extract(page);
    await show(`Postagem ${position}/${total}: ${result.comments?.length ?? 0} comentários salvos. ${result.partial ? 'Checkpoint salvo; continuará em outra rodada.' : 'Concluída. Indo para a próxima.'}`);
    await page.waitForTimeout(5000);
    return result;
  }, observe);
  try {
    await database.onModuleInit();
    const snapshot = JSON.parse(await readFile(`data/browser-demo/${username}/checkpoint.json`, 'utf8'));
    const links = (snapshot.links as string[]).flatMap(path => {
      const match = path.match(/\/(p|reel)\/([\w-]+)\//);
      return match ? [{ shortcode: match[2], type: match[1] === 'reel' ? 'reel' as const : 'post' as const,
        url: `https://www.instagram.com${path}` }] : [];
    });
    await database.captureLinks(links, `profile:${username}`);
    total = links.length;
    const pending: typeof links = [];
    let skipped = 0;
    for (const item of links) {
      const post = await database.collection('posts').findOne({ shortcode: item.shortcode });
      const stored = await database.collection('comments').countDocuments({ shortcode: item.shortcode,
        isPlaceholder: false, isDeleted: { $ne: true } });
      if (post && !post.refreshRequestedAt && publicationReady(post, stored)) { skipped++; continue; }
      pending.push(item);
    }
    console.log(JSON.stringify({ event: 'visible_cycle_plan', discovered: total, skipped, pending: pending.length }));
    total = pending.length;
    for (const item of pending) {
      position++;
      console.log(JSON.stringify({ event: 'visible_cycle_post_started', position, total, shortcode: item.shortcode }));
      const result = await collector.comments(item.shortcode, '1000');
      console.log(JSON.stringify({ event: 'visible_cycle_post_saved', position, shortcode: item.shortcode,
        comments: result.comments.length, complete: !result.partial }));
      await database.collection('browser_demo_progress').updateOne({ username }, { $set: {
        position, total, lastShortcode: item.shortcode, updatedAt: new Date().toISOString() } }, { upsert: true });
    }
    console.log(JSON.stringify({ event: 'visible_cycle_finished', processed: position }));
  } finally {
    await session.close(); coordination.close();
    await database.onModuleDestroy(); await database.onApplicationShutdown();
  }
}
void main().catch(error => { console.error(JSON.stringify({ event: 'visible_cycle_stopped',
  reason: error?.reason || error?.getResponse?.()?.reason || 'collection_unavailable' })); process.exitCode = 1; });
