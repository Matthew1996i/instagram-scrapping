import type { Db } from 'mongodb';
import type { ConnectionStore, Identity } from './types';
import { ConnectionError } from './types';
import type { MetaProvider } from './meta-provider';
import type { TokenVault } from './token-vault';
import type { StoryMetrics } from './story-insights';
import { insightRange } from './account-insights';
type SavedStory = { _id: string; workspaceId: string; instagramId: string; id: string; caption: string; type: string | null;
  publishedAt: string; image: string | null; metrics: StoryMetrics; collectedAt: string };
export class StoriesService {
  constructor(private readonly database: Db, private readonly store: ConnectionStore, private readonly provider: MetaProvider, private readonly vault: TokenVault) {}
  private async connection(identity: Identity, username: string) {
    if (!identity.permissions.includes('profiles:view')) throw new ConnectionError(403, 'Sem permissão para consultar este perfil.');
    const connection = (await this.store.list(identity.workspaceId)).find(account => account.status === 'connected' && account.username === username && account.encryptedToken);
    if (!connection) throw new ConnectionError(404, 'Perfil não conectado neste workspace.');
    return connection;
  }
  async read(identity: Identity, username: string, from: string, to: string) {
    insightRange(from, to);
    const connection = await this.connection(identity, username), collection = this.database.collection<SavedStory>('official_story_history');
    const result = await this.provider.stories(connection.instagramId, this.vault.decrypt(connection.encryptedToken!, identity.workspaceId, connection.instagramId));
    const liveIds = new Set(result.stories.map(story => story.id));
    for (const story of result.stories) {
      if (!story.timestamp || !Number.isFinite(Date.parse(story.timestamp))) continue;
      const id = `${identity.workspaceId}:${connection.instagramId}:${story.id}`, previous = await collection.findOne({ _id: id });
      const metrics = Object.fromEntries(Object.entries(story.metrics).map(([key, value]) => [key, value ?? previous?.metrics[key as keyof StoryMetrics] ?? null])) as StoryMetrics;
      const image = story.thumbnail_url || (story.media_type !== 'VIDEO' ? story.media_url : undefined) || previous?.image || null;
      await collection.updateOne({ _id: id }, { $set: { workspaceId: identity.workspaceId, instagramId: connection.instagramId, id: story.id,
        caption: story.caption || previous?.caption || '', type: story.media_type || null, publishedAt: new Date(story.timestamp).toISOString(), image, metrics, collectedAt: result.fetchedAt } }, { upsert: true });
    }
    const stories = await collection.find({ workspaceId: identity.workspaceId, instagramId: connection.instagramId,
      publishedAt: { $gte: new Date(from).toISOString(), $lte: new Date(to).toISOString() } }).sort({ publishedAt: -1 }).toArray();
    return { fetchedAt: result.fetchedAt, hasMore: result.hasMore, history: true, stories: stories.map(story => ({ id: story.id,
      caption: story.caption, type: story.type, publishedAt: story.publishedAt, hasImage: !!story.image,
      metrics: story.metrics, collectedAt: story.collectedAt, source: liveIds.has(story.id) ? 'live' : 'history' })) };
  }
  async image(identity: Identity, username: string, id: string) {
    const connection = await this.connection(identity, username);
    const saved = await this.database.collection<SavedStory>('official_story_history').findOne({ _id: `${identity.workspaceId}:${connection.instagramId}:${id}` });
    if (!saved?.image) throw new ConnectionError(404, 'Imagem do story indisponível.');
    return { url: saved.image };
  }
}
