import 'dotenv/config';
import { DatabaseService } from '../src/database.service';
import { InstagramService } from '../src/instagram.service';
import { InstagramSession } from '../src/instagram-session';
import { selectedLogin } from '../src/instagram-logins';
import { createLoginRequestGate } from '../src/login-request-gate';
import { validateUsername } from '../src/config';
import { publicationReady } from '../src/publication-readiness';
import { comparePostMetrics } from '../src/post-mapping';

async function main() {
  const username = validateUsername(process.argv[2] || 'ipr.blefaroplastia');
  const { options } = selectedLogin();
  if (!process.env.MONGO_PASSWORD) throw new Error('local_database_unconfigured');
  process.env.MONGODB_URI = `mongodb://instagram:${encodeURIComponent(process.env.MONGO_PASSWORD)}@127.0.0.1:27017/instagram?authSource=admin`;
  process.env.REDIS_HOST = '127.0.0.1'; process.env.COLLECTION_ENABLED = 'false';
  const gate = await createLoginRequestGate(options.sessionFile, options.email, process.env);
  const session = new InstagramSession({ ...options, headless: false, profileDir: './data/browser-audit-demo' });
  session.setRequestGate(gate.gate);
  const database = new DatabaseService(); const collector = new InstagramService(database);
  let stage = `Descobrindo @${username} e comparando com o MongoDB local`;
  (collector as any).withPage = (url: string, extract: any, observe: any, retain: any) => session.run(url, async page => {
    await page.bringToFront();
    const banner = async () => {
      const checkpoint = await database.collection('profile_mapping_checkpoints').findOne({ _id: username } as any);
      await page.evaluate(message => {
        let panel = document.getElementById('mapping-audit');
        if (!panel) { panel = document.createElement('aside'); panel.id = 'mapping-audit';
          panel.style.cssText = 'position:fixed;right:12px;top:12px;z-index:2147483647;background:#211a36;color:#fff;border:1px solid #a892ff;padding:16px;border-radius:8px;font:15px system-ui;max-width:480px';
          document.body.appendChild(panel); }
        panel.textContent = message;
      }, `${stage}. Banco local: ${checkpoint?.completed ?? 0} completos / ${checkpoint?.discovered ?? 0} descobertos.`);
    };
    await banner();
    const timer = setInterval(() => { void banner().catch(() => undefined); }, 3000);
    try { const result = await extract(page); await page.waitForTimeout(3000); return result; }
    finally { clearInterval(timer); }
  }, observe, retain);
  try {
    await database.onModuleInit();
    let profile;
    do {
      profile = await collector.profile(username, '2000');
      console.log(JSON.stringify({ event: 'visible_discovery_checkpoint', discovered: profile.discoveredCount,
        reported: profile.counts?.posts, complete: profile.discoveryComplete }));
    } while (!profile.discoveryComplete);
    let skipped = 0; let mapped = 0;
    for (const link of profile.links) {
      const post = await database.collection('posts').findOne({ shortcode: link.shortcode });
      const stored = await database.collection('comments').countDocuments({ shortcode: link.shortcode,
        isPlaceholder: false, isDeleted: { $ne: true } });
      const comparison = comparePostMetrics(post?.media?.metrics, link.preview?.metrics);
      const observed = comparison.unavailable.length < 7;
      if (post && publicationReady(post, stored) && observed && comparison.differences.length === 0 && !post.refreshRequestedAt) {
        await database.finalizeStoredPost(link.shortcode); skipped++; continue;
      }
      stage = `${link.shortcode}: ${comparison.differences.length} divergências; ${skipped} sem alteração; ${mapped} atualizadas`;
      // Reads current media, compares counters, and resumes comments only if needed.
      const result = await collector.comments(link.shortcode, '1000');
      mapped++;
      console.log(JSON.stringify({ event: 'visible_mapping_result', shortcode: link.shortcode,
        differences: comparison.differences.map(d => d.field), comments: result.comments.length, complete: !result.partial }));
    }
    console.log(JSON.stringify({ event: 'visible_audit_finished', username, skipped, mapped }));
  } finally {
    await session.close(); gate.close(); await database.onModuleDestroy(); await database.onApplicationShutdown();
  }
}
void main().catch(error => { console.error(JSON.stringify({ event: 'visible_audit_paused',
  reason: error?.reason || error?.getResponse?.()?.reason || 'collection_unavailable' })); process.exitCode = 1; });
