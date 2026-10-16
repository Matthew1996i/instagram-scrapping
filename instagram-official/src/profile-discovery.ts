import type { Db } from 'mongodb';
import { ConnectionError, type ConnectionStore, type Identity } from './types';
import type { FacebookProvider } from './facebook-provider';
import type { MetaProvider } from './meta-provider';
import type { TokenVault } from './token-vault';
import type { OfficialProfile } from './profile-types';
import { listConnectedProfiles } from './connected-profiles';
import { preview, projectProfile } from './profile-projection';
import { cachedProfilePhoto } from './cached-profile-photo';

type CachedProfile = { _id: string; profile?: OfficialProfile; fetchedAt?: string; retryAt?: Date; projectedAt?: string };
export class ProfileDiscovery {
  private readonly pending = new Map<string, Promise<OfficialProfile>>();
  constructor(private readonly database: Db, private readonly captures: Db, private readonly store: ConnectionStore,
    private readonly provider: MetaProvider, private readonly vault: TokenVault, private readonly now = Date.now, private readonly discoveryProvider?: FacebookProvider) {}
  async list(identity: Identity) {
    const profiles = await listConnectedProfiles(this.store, identity, async username => {
    const saved = await this.database.collection<CachedProfile>('official_profile_cache').findOne({ _id: `${identity.workspaceId}:${username}:${username}` });
    const result = saved?.profile && saved.fetchedAt ? { profile: saved.profile, fetchedAt: saved.fetchedAt } : await this.live(identity, username);
    return preview(result.profile, result.fetchedAt);
  });
    const saved = this.store.listPublic ? await this.store.listPublic(identity.workspaceId) : [];
    const photos = new Map(saved.map(account => [account.username, account.imageUrl]));
    return profiles.map(profile => ({ ...profile, imageUrl: photos.get(profile.username) || profile.imageUrl }));
  }
  async detail(identity: Identity, username: string) {
    const connection = (await this.store.list(identity.workspaceId)).find(account => account.status === 'connected' && account.username === username);
    if (!connection) throw new ConnectionError(404, 'Perfil não conectado neste workspace.');
    const { profile, fetchedAt } = await this.live(identity, username);
    return { ...profile, connectionId: connection._id, fetchedAt };
  }
  async mediaDetail(identity: Identity, username: string) {
    if (!identity.permissions.includes('profiles:view')) throw new ConnectionError(403, 'Sem permissão para consultar este perfil.');
    const active = (await this.store.list(identity.workspaceId)).some(account => account.status === 'connected' && account.username === username);
    if (!active) throw new ConnectionError(404, 'Perfil não conectado neste workspace.');
    const saved = await this.database.collection<CachedProfile>('official_profile_cache').findOne({ _id: `${identity.workspaceId}:${username}:${username}` });
    if (!saved?.profile || !saved.fetchedAt) return this.detail(identity, username);
    return { ...saved.profile, fetchedAt: saved.fetchedAt };
  }
  private async live(identity: Identity, username: string) {
    if (!identity.permissions.includes('profiles:view')) throw new ConnectionError(403, 'Sem permissão para consultar este perfil.');
    if (!/^[a-z0-9._]{1,30}$/.test(username)) throw new ConnectionError(400, 'Informe um usuário válido do Instagram.');
    const profile = await this.fetch(identity, username), fetchedAt = new Date(this.now()).toISOString();
    // Keep media metadata for authenticated image delivery, never as a metrics fallback.
    await this.database.collection<CachedProfile>('official_profile_cache').updateOne({ _id: `${identity.workspaceId}:${username}:${username}` },
      { $set: { profile, fetchedAt }, $unset: { retryAt: '' } }, { upsert: true });
    return { profile, fetchedAt };
  }
  async lookup(identity: Identity, username: string, persist = false) {
    if (!/^[a-z0-9._]{1,30}$/.test(username)) throw new ConnectionError(400, 'Informe um usuário válido do Instagram.');
    const allowed = ['profiles:create', 'profiles:view'].some(permission => identity.permissions.includes(permission));
    if (!allowed) throw new ConnectionError(403, 'Sem permissão para consultar este perfil.');
    if (persist && (!identity.permissions.includes('profiles:view') || !await this.captures.collection('profile_subscriptions').findOne({
      workspace_id: identity.workspaceId, username, deleted_at: { $exists: false } }))) throw new ConnectionError(404, 'Perfil não cadastrado no workspace.');
    const canonical = persist ? await this.captures.collection('registered_profiles').findOne({ username }) : null;
    const handle = typeof canonical?.instagram_username === 'string' ? canonical.instagram_username : username;
    if (!/^[a-z0-9._]{1,30}$/.test(handle)) throw new ConnectionError(400, 'Usuário inválido.');
    const connection = (await this.store.list(identity.workspaceId)).find(account => account.status === 'connected' && account.encryptedDiscoveryToken);
    if (!connection || !this.discoveryProvider) throw new ConnectionError(409, 'Em Monitoramento, habilite a autorização pela Meta antes de adicionar ou atualizar contas observadas.');
    const key = `${identity.workspaceId}:${username}:${handle}`, cache = this.database.collection<CachedProfile>('official_profile_cache');
    let pending = this.pending.get(key);
    if (!pending) {
      pending = this.discoveryProvider.discover(handle, this.vault.decrypt(connection.encryptedDiscoveryToken!, identity.workspaceId, connection.instagramId), connection.instagramId)
        .finally(() => this.pending.delete(key));
      this.pending.set(key, pending);
    }
    const profile = await pending, fetchedAt = new Date(this.now()).toISOString();
    await cache.updateOne({ _id: key }, { $set: { profile, fetchedAt }, $unset: { retryAt: '' } }, { upsert: true });
    if (persist) await projectProfile(this.captures, username, profile, fetchedAt);
    const photo = await cachedProfilePhoto(this.captures, identity.workspaceId, username, this.now());
    return { ...preview(profile, fetchedAt), ...(photo ? { imageUrl: photo } : {}) };
  }

  private async fetch(identity: Identity, username: string) {
    const connections = (await this.store.list(identity.workspaceId)).filter(connection => connection.status === 'connected' && connection.encryptedToken);
    if (!connections.length) throw new ConnectionError(503, 'Conecte uma conta profissional em Conexões para consultar a API oficial.');
    const connection = connections.find(account => account.username.toLowerCase() === username);
    if (!connection) throw new ConnectionError(422, 'Conecte este perfil em Conexões para consultar seus dados pela API oficial do Instagram.');
    return this.provider.discover(username, this.vault.decrypt(connection.encryptedToken!, identity.workspaceId, connection.instagramId), connection.instagramId);
  }
}
