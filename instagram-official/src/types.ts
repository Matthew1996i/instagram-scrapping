export class ConnectionError extends Error {
  constructor(readonly status: number, message: string, readonly reason?: string, readonly monitoring = false) { super(message); }
}
export type Identity = { userId: string; workspaceId: string; permissions: string[]; profileScope?: string[] | null };
export type Connection = {
  _id: string; workspaceId: string; instagramId: string; username: string; name: string;
  pageId: string; pageName: string; connectedBy: string; connectedAt: string; updatedAt: string;
  status: 'connected' | 'disconnected'; encryptedToken?: string; encryptedDiscoveryToken?: string; revision: number;
};
export type PublicConnection = Omit<Connection, 'workspaceId' | 'connectedBy' | 'encryptedToken' | 'encryptedDiscoveryToken' | 'revision'> & { monitoringAuthorized: boolean; imageUrl?: string | null };
export type OAuthState = Pick<Identity, 'userId' | 'workspaceId'> & { _id: string; expiresAt: Date; connectionId?: string; revision?: number; provider?: 'instagram' | 'discovery' };
export type AuthorizedAccount = { instagramId: string; username: string; name: string; pageId: string; pageName: string; token: string };
export type Provider = {
  configured: boolean;
  authorizationUrl(state: string): string;
  exchange(code: string): Promise<AuthorizedAccount[]>;
};
export type ConnectionStore = {
  list(workspaceId: string): Promise<Connection[]>;
  listPublic?(workspaceId: string): Promise<PublicConnection[]>;
  find(workspaceId: string, id: string): Promise<Connection | null>;
  createState(state: OAuthState): Promise<void>;
  consumeState(digest: string, identity: Identity, now: Date): Promise<OAuthState | null>;
  save(identity: Identity, accounts: AuthorizedAccount[], state: OAuthState): Promise<void>;
  disconnectMonitoring?(identity: Identity, id: string): Promise<boolean>;
  disconnect(identity: Identity, id: string): Promise<boolean>;
};
export const publicConnection = (connection: Connection): PublicConnection => ({
  monitoringAuthorized: !!connection.encryptedDiscoveryToken && connection.status === 'connected',
  _id: connection._id, instagramId: connection.instagramId, username: connection.username,
  name: connection.name, pageId: connection.pageId, pageName: connection.pageName,
  connectedAt: connection.connectedAt, updatedAt: connection.updatedAt, status: connection.status,
});
