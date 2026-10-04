import 'dotenv/config';
import { HttpException } from '@nestjs/common';
import { chromium, request } from 'playwright';
import { selectedLogin } from '../src/instagram-logins';
import { InstagramSession } from '../src/instagram-session';
import { createLoginRequestGate } from '../src/login-request-gate';
import { TorEgress } from '../src/tor-egress';
import { profileCounts, profileUser } from '../src/social-graph';
import { object } from '../src/engagement-parser';
import { validateUsername } from '../src/config';
import { DatabaseService } from '../src/database.service';

async function main() {
  const { index, options } = selectedLogin();
  if (!options.tor || !options.proxy) throw new Error('Enable TOR_LOGIN_INDEX for the selected LOGIN_INDEX');
  const username = validateUsername(process.argv[2] || 'ipr.blefaroplastia');
  const egress = new TorEgress(options.tor, index);
  await egress.verify();
  // Verify both actual application transports, without sending account cookies to the IP checker.
  const probe = await request.newContext({ proxy: options.proxy });
  try {
    const response = await probe.get('https://check.torproject.org/api/ip', { timeout: 30_000 });
    if (!response.ok() || (await response.json()).IsTor !== true) throw new Error('HTTP transport is not using Tor');
    console.log('HTTP transport verified through Tor');
  } finally { await probe.dispose(); }
  const browser = await chromium.launch({ headless: true, proxy: options.proxy });
  try {
    const page = await browser.newPage();
    const response = await page.goto('https://check.torproject.org/api/ip', { timeout: 30_000 });
    if (!response?.ok() || (await response.json()).IsTor !== true) throw new Error('Browser transport is not using Tor');
    console.log('Browser transport verified through Tor');
  } finally { await browser.close(); }

  const coordination = await createLoginRequestGate(options.sessionFile, options.email,
    { ...process.env, REDIS_HOST: '127.0.0.1' });
  const session = new InstagramSession({ ...options, headless: true, account: `login_${index}` });
  session.setRequestGate(coordination.gate);
  coordination.gate.setOnRateLimited(async () => { await session.resetTransport(); await egress.rotate(); });
  const database = new DatabaseService();
  try {
    if (!process.env.MONGO_PASSWORD) throw new Error('MONGO_PASSWORD is required for the local database');
    process.env.MONGODB_URI = `mongodb://instagram:${encodeURIComponent(process.env.MONGO_PASSWORD)}@127.0.0.1:27017/instagram?authSource=admin`;
    process.env.MONGODB_DATABASE = 'instagram';
    await database.onModuleInit();
    const result = await session.runMetricsApi(async api => {
      const payload = await api.json(`/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`);
      const counts = profileCounts(payload, username);
      const user = profileUser(payload);
      if (counts.followers === null || counts.following === null) throw new Error('profile_counts_not_exposed');
      const metric = { username, capturedAt: new Date().toISOString(), ...counts,
        posts: user.media_count ?? object(user.edge_owner_to_timeline_media).count ?? null };
      await database.saveProfileMetric(metric);
      return metric;
    });
    console.log(JSON.stringify({ event: 'tor_metric_saved', login: index, ...result }));
  } finally {
    await session.close();
    coordination.close();
    await database.onModuleDestroy();
    await database.onApplicationShutdown();
  }
}

void main().catch(error => {
  // Fixed error codes only; browser errors may contain URLs and request headers.
  const body = error instanceof HttpException ? error.getResponse() as { reason?: string; nextRetryAt?: string } : null;
  console.error(JSON.stringify({ event: 'tor_test_failed', reason: body?.reason || 'test_unavailable',
    nextRetryAt: body?.nextRetryAt ?? null }));
  process.exitCode = 1;
});
