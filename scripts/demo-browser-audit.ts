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
    try { return await extract(page); }
    finally { clearInterval(timer); }
  }, observe, retain);
  try {
    await database.onModuleInit();
    let mapped = 0;
    for (;;) {
      stage = `Descobrindo o próximo lote de @${username} e comparando com o MongoDB local`;
      const profile = await collector.profile(username, '2000');
      const pending = profile.discoveryBatch?.pendingShortcodes ?? [];
      console.log(JSON.stringify({ event: 'visible_discovery_batch', discovered: profile.discoveredCount,
        reported: profile.counts?.posts, discoveryComplete: profile.discoveryComplete, pending: pending.length }));
      if (profile.discoveryComplete && !pending.length) break;
      for (const shortcode of pending) {
        stage = `${shortcode}: comparando métricas e mapeando pendências. ${mapped} postagens concluídas nesta execução`;
        let result;
        do {
          result = await collector.comments(shortcode, '1000');
          console.log(JSON.stringify({ event: 'visible_mapping_result', shortcode,
            comments: result.comments.length, complete: !result.partial }));
          if (result.partial && !result.coverage.nextCursor && result.coverage.status !== 'complete')
            throw new Error('comment_pagination_unavailable');
        } while (result.partial);
        mapped++;
      }
    }
    console.log(JSON.stringify({ event: 'visible_audit_finished', username, mapped }));
  } finally {
    await session.close(); gate.close(); await database.onModuleDestroy(); await database.onApplicationShutdown();
  }
}
void main().catch(error => { console.error(JSON.stringify({ event: 'visible_audit_paused',
  reason: error?.reason || error?.getResponse?.()?.reason || 'collection_unavailable' })); process.exitCode = 1; });
