import { ConnectionError, type ConnectionStore, type Identity } from './types';
import type { ProfilePreview } from './profile-types';

export const listConnectedProfiles = async (store: ConnectionStore, identity: Identity,
  lookup: (username: string) => Promise<ProfilePreview>) => {
  if (!identity.permissions.includes('profiles:view') || identity.profileScope === undefined)
    throw new ConnectionError(403, 'Sem permissão para consultar perfis.');
  const connections = (await store.list(identity.workspaceId)).filter(connection => connection.status === 'connected' &&
    (identity.profileScope === null || identity.profileScope?.includes(connection.username)));
  const profiles = [];
  for (let offset = 0; offset < connections.length; offset += 3) {
    profiles.push(...await Promise.all(connections.slice(offset, offset + 3).map(async connection => {
      const base = { monitoringAuthorized: !!connection.encryptedDiscoveryToken, connectionId: connection._id, instagramId: connection.instagramId, username: connection.username,
        name: connection.name, connectedAt: connection.connectedAt, updatedAt: connection.updatedAt };
      try { return { ...base, ...await lookup(connection.username), available: true, error: null }; }
      catch { return { ...base, imageUrl: null, followers: null, posts: null, fetchedAt: null,
        available: false, error: 'Não foi possível atualizar os dados deste perfil. Tente novamente em instantes.' }; }
    })));
  }
  return profiles;
};
