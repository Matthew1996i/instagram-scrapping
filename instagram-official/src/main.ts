import 'dotenv/config';
import { createServer } from 'node:http';
import { MongoClient } from 'mongodb';
import { CommentsService } from './comments-service';
import { ConnectionsService } from './connections';
import { MongoConnectionStore } from './mongo-store';
import { FacebookProvider } from './facebook-provider';
import { MetaProvider } from './meta-provider';
import { TokenVault } from './token-vault';
import { connectionHandler } from './http';
import { StoriesService } from './stories-service';
import { MetricsService } from './metrics-service';
import { ProfileDiscovery } from './profile-discovery';

const main = async () => {
  if (!process.env.OFFICIAL_MONGODB_URI || !process.env.OFFICIAL_SERVICE_KEY) throw new Error('Missing service configuration');
  const port = Number(process.env.OFFICIAL_PORT || 3006);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
  const client = await new MongoClient(process.env.OFFICIAL_MONGODB_URI, { maxPoolSize: 10, serverSelectionTimeoutMS: 5000 }).connect();
  const database = client.db(process.env.OFFICIAL_MONGODB_DATABASE || 'instagram_official');
  const vault = new TokenVault(process.env.OFFICIAL_TOKEN_ENCRYPTION_KEY || '');
  const store = new MongoConnectionStore(database, vault, process.env.OFFICIAL_CAPTURE_DATABASE ? client.db(process.env.OFFICIAL_CAPTURE_DATABASE) : undefined);
  await store.initialize();
  await database.collection('official_metric_history').createIndex({ workspaceId: 1, instagramId: 1, capturedAt: 1 });
  await database.collection('official_story_history').createIndex({ workspaceId: 1, instagramId: 1, publishedAt: 1 });
  const provider = new MetaProvider({ appId: process.env.META_INSTAGRAM_APP_ID || '', appSecret: process.env.META_INSTAGRAM_APP_SECRET || '',
    redirectUri: process.env.META_REDIRECT_URI || '', version: process.env.META_GRAPH_VERSION || '' });
  const discoveryProvider = new FacebookProvider({ appId: process.env.META_APP_ID || '', appSecret: process.env.META_APP_SECRET || '', redirectUri: process.env.META_REDIRECT_URI || '', version: process.env.META_GRAPH_VERSION || '' });
  if (!process.env.OFFICIAL_CAPTURE_DATABASE) throw new Error('Configure OFFICIAL_CAPTURE_DATABASE');
  const discovery = new ProfileDiscovery(database, client.db(process.env.OFFICIAL_CAPTURE_DATABASE), store, provider, vault, Date.now, discoveryProvider);
  const server = createServer(connectionHandler(new ConnectionsService(store, provider, Date.now, discoveryProvider), async () => {
    try { await database.command({ ping: 1 }); return true; } catch { return false; }
  }, async identity => {
    const bucket = Math.floor(Date.now() / 60_000);
    const result = await database.collection<{ _id: string; count: number; expiresAt: Date }>('connection_http_limits').findOneAndUpdate(
      { _id: `${identity.workspaceId}:${identity.userId}:${bucket}` }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 2) * 60_000) } },
      { upsert: true, returnDocument: 'after' });
    return !!result && result.count <= 60;
  }, discovery, new MetricsService(store, provider, vault), new StoriesService(database, store, provider, vault), new CommentsService(store, provider, vault)));
  server.requestTimeout = 60_000; server.headersTimeout = 10_000;
  server.listen(port, process.env.OFFICIAL_HOST || '127.0.0.1', () => console.log(`Instagram official service listening on port ${port}`));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => server.close(() => { void client.close(); }));
};
void main().catch(() => { console.error('Instagram official service startup failed: verify database and configuration'); process.exitCode = 1; });
