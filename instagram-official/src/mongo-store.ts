import { savedConnections } from './saved-connections';
import { randomUUID } from 'node:crypto';
import type { Db } from 'mongodb';
import { ConnectionError, type AuthorizedAccount, type Connection, type ConnectionStore, type Identity, type OAuthState } from './types';
import type { TokenVault } from './token-vault';

export class MongoConnectionStore implements ConnectionStore {
  constructor(private readonly database: Db, private readonly vault: TokenVault, private readonly captures?: Db) {}
  private connections() { return this.database.collection<Connection>('instagram_connections'); }
  private states() { return this.database.collection<OAuthState>('instagram_oauth_states'); }
  async initialize() {
    await this.connections().createIndex({ workspaceId: 1, instagramId: 1 }, { unique: true });
    await this.states().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.database.collection('connection_http_limits').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }
  list(workspaceId: string) { return this.connections().find({ workspaceId }).sort({ username: 1 }).toArray(); }
  async listPublic(workspaceId: string) { return savedConnections(this.database, workspaceId, await this.list(workspaceId), this.captures); }
  find(workspaceId: string, id: string) { return this.connections().findOne({ _id: id, workspaceId }); }
  async createState(state: OAuthState) { await this.states().insertOne(state); }
  consumeState(digest: string, identity: Identity, now: Date) {
    return this.states().findOneAndDelete({ _id: digest, userId: identity.userId, workspaceId: identity.workspaceId, expiresAt: { $gt: now } });
  }
  async save(identity: Identity, accounts: AuthorizedAccount[], state: OAuthState) {
    const updatedAt = new Date().toISOString();
    for (const account of accounts) {
      const encryptedToken = this.vault.encrypt(account.token, identity.workspaceId, account.instagramId);
      const filter = state.connectionId ? { _id: state.connectionId, workspaceId: identity.workspaceId, revision: state.revision }
        : { workspaceId: identity.workspaceId, instagramId: account.instagramId };
      const result = await this.connections().updateOne(filter, {
        $set: { instagramId: account.instagramId, username: account.username, name: account.name,
          ...(state.provider === 'discovery' ? { encryptedDiscoveryToken: encryptedToken, pageId: account.pageId, pageName: account.pageName } : { encryptedToken }), status: 'connected', updatedAt, connectedBy: identity.userId },
        $inc: { revision: 1 },
        ...(!state.connectionId ? { $setOnInsert: { _id: randomUUID(), workspaceId: identity.workspaceId, connectedAt: updatedAt } } : {}),
      }, { upsert: !state.connectionId });
      if (state.connectionId && !result.matchedCount) throw new ConnectionError(409, 'A conexão mudou. Inicie a reconexão novamente.');
    }
  }
  async disconnectMonitoring(identity: Identity, id: string) {
    const result = await this.connections().updateOne({ _id: id, workspaceId: identity.workspaceId, status: 'connected' }, {
      $unset: { encryptedDiscoveryToken: '', pageId: '', pageName: '' },
      $set: { updatedAt: new Date().toISOString() }, $inc: { revision: 1 },
    });
    await this.states().deleteMany({ workspaceId: identity.workspaceId, connectionId: id, provider: 'discovery' });
    return result.matchedCount === 1;
  }
  async disconnect(identity: Identity, id: string) {
    const result = await this.connections().updateOne({ _id: id, workspaceId: identity.workspaceId }, {
      $set: { status: 'disconnected', updatedAt: new Date().toISOString() }, $unset: { encryptedToken: '', encryptedDiscoveryToken: '' }, $inc: { revision: 1 },
    });
    await this.states().deleteMany({ workspaceId: identity.workspaceId, connectionId: id });
    return result.matchedCount === 1;
  }
}
