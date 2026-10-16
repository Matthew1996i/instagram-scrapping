import type { ConnectionStore, Identity } from './types';
import { ConnectionError } from './types';
import type { MetaProvider } from './meta-provider';
import type { TokenVault } from './token-vault';
import type { OfficialComments } from './official-comments';
export class CommentsService {
  private readonly pending = new Map<string, Promise<OfficialComments>>();
  constructor(private readonly store: ConnectionStore, private readonly provider: MetaProvider, private readonly vault: TokenVault) {}
  async read(identity: Identity, username: string, from: string, to: string): Promise<OfficialComments> {
    if (!identity.permissions.includes('profiles:view')) throw new ConnectionError(403, 'Sem permissão para consultar comentários.');
    const start = Date.parse(from), end = Date.parse(to);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || end - start > 366 * 86400000) throw new ConnectionError(400, 'Período inválido.');
    const account = (await this.store.list(identity.workspaceId)).find(row => row.status === 'connected' && row.username === username && row.encryptedToken);
    if (!account) throw new ConnectionError(404, 'Perfil não conectado neste workspace.');
    const key = `${identity.workspaceId}:${account.instagramId}:${account.revision}:${from}:${to}`;
    let result = this.pending.get(key);
    if (!result) {
      result = this.provider.comments(account.instagramId, this.vault.decrypt(account.encryptedToken!, identity.workspaceId, account.instagramId), start, end)
        .catch(error => { if (error instanceof ConnectionError && error.status === 403) return { status: 'permission_required' as const, comments: [], publications: 0, fetchedAt: new Date().toISOString() }; throw error; })
        .finally(() => this.pending.delete(key));
      this.pending.set(key, result);
    }
    return result;
  }
}
