import { createHash, randomBytes } from 'node:crypto';
import { ConnectionError, publicConnection, type ConnectionStore, type Identity, type Provider } from './types';

export const stateDigest = (value: string) => createHash('sha256').update(value).digest('hex');
export class ConnectionsService {
  constructor(private readonly store: ConnectionStore, private readonly provider: Provider, private readonly now = Date.now, private readonly discoveryProvider?: Provider) {}
  async monitoringStatus(identity: Identity) {
    return { authorized: (await this.store.list(identity.workspaceId)).some(connection => connection.status === 'connected' && !!connection.encryptedDiscoveryToken) };
  }
  async list(identity: Identity) {
    return { configured: this.provider.configured, connections: this.store.listPublic ? await this.store.listPublic(identity.workspaceId) : (await this.store.list(identity.workspaceId)).map(publicConnection) };
  }
  async authorize(identity: Identity, connectionId?: string, mode: 'instagram' | 'discovery' = 'instagram') {
    const provider = mode === 'discovery' ? this.discoveryProvider : this.provider;
    if (mode === 'discovery' && !connectionId) throw new ConnectionError(400, 'Conecte primeiro sua conta do Instagram.');
    if (!provider?.configured) throw new ConnectionError(503, 'A integração com a Meta ainda não foi configurada.');
    const connection = connectionId ? await this.store.find(identity.workspaceId, connectionId) : null;
    if (mode === 'discovery' && connection && (connection.status !== 'connected' || !connection.encryptedToken)) throw new ConnectionError(409, 'Conecte primeiro sua conta pelo Instagram.');
    if (connectionId && !connection) throw new ConnectionError(404, 'Conexão não encontrada.');
    const state = randomBytes(32).toString('base64url');
    await this.store.createState({ _id: stateDigest(state), userId: identity.userId, workspaceId: identity.workspaceId, provider: mode, expiresAt: new Date(this.now() + 600_000),
      ...(connection ? { connectionId: connection._id, revision: connection.revision } : {}) });
    return { authorizationUrl: provider.authorizationUrl(state) };
  }
  async complete(identity: Identity, input: Record<string, unknown>) {
    if (typeof input.state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.state))
      throw new ConnectionError(400, 'Autorização inválida. Inicie a conexão novamente.');
    const state = await this.store.consumeState(stateDigest(input.state), identity, new Date(this.now()));
    if (!state) throw new ConnectionError(400, 'Autorização expirada ou já utilizada. Inicie a conexão novamente.');
    if (!identity.permissions.includes(state.connectionId ? 'connections:update' : 'connections:create'))
      throw new ConnectionError(403, 'Sem permissão para concluir esta conexão.');
    if (input.error) throw new ConnectionError(400, 'A autorização foi cancelada na Meta.', 'authorization_cancelled', state.provider === 'discovery');
    if (typeof input.code !== 'string' || !input.code || input.code.length > 4096)
      throw new ConnectionError(400, 'Código de autorização inválido.');
    const provider = state.provider === 'discovery' ? this.discoveryProvider : this.provider;
    if (!provider?.configured) throw new ConnectionError(503, 'Autorização de Monitoramento indisponível.');
    const accounts = await provider.exchange(input.code).catch(error => {
      if (error instanceof ConnectionError) throw new ConnectionError(error.status, error.message, error.reason || 'meta_authorization_failed', state.provider === 'discovery');
      throw error;
    });
    const current = state.connectionId ? await this.store.find(identity.workspaceId, state.connectionId) : null;
    if (state.connectionId && !current) throw new ConnectionError(404, 'Conexão não encontrada.');
    if (state.provider === 'discovery') console.info(JSON.stringify({ event: 'monitoring_authorization_result', accounts: accounts.length, matchesId: accounts.filter(account => account.instagramId === current?.instagramId).length, matchesUsername: accounts.filter(account => account.username.toLowerCase() === current?.username.toLowerCase()).length }));
    const selected = current ? accounts.filter(account => account.instagramId === current.instagramId) : accounts;
    if (!accounts.length && state.provider === 'discovery') throw new ConnectionError(400, 'A Meta não retornou uma Página vinculada à conta selecionada. Autorize a Página correspondente no Facebook.', 'no_linked_page', true);
    if (!selected.length) throw new ConnectionError(400, current
      ? 'A conta selecionada não foi autorizada. Reconecte usando a conta correspondente.'
      : 'Nenhuma conta profissional do Instagram foi autorizada.', 'account_not_authorized', state.provider === 'discovery');
    await this.store.save(identity, selected, state);
    return { connected: selected.length, monitoring: state.provider === 'discovery' };
  }
  async disconnectMonitoring(identity: Identity, id: string) {
    if (!identity.permissions.includes('connections:delete')) throw new ConnectionError(403, 'Sem permissão para remover a autorização.');
    if (!this.store.disconnectMonitoring) throw new ConnectionError(503, 'Serviço indisponível.');
    if (!await this.store.disconnectMonitoring(identity, id)) throw new ConnectionError(404, 'Conexão não encontrada.');
    return { disconnected: true };
  }
  async disconnect(identity: Identity, id: string) {
    if (!await this.store.disconnect(identity, id)) throw new ConnectionError(404, 'Conexão não encontrada.');
    return { disconnected: true };
  }
}
