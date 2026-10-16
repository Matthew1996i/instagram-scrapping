import { demographicParameters } from './audience-demographics';
import type { ConnectionStore, Identity } from './types';
import { ConnectionError } from './types';
import { insightRange, type AccountInsights } from './account-insights';
import type { MetaProvider } from './meta-provider';
import type { TokenVault } from './token-vault';

export class MetricsService {
  private readonly pending = new Map<string, Promise<AccountInsights>>();
  constructor(private readonly store: ConnectionStore, private readonly provider: MetaProvider, private readonly vault: TokenVault) {}
  async demographics(identity: Identity, username: string, audience: string, timeframe: string) {
    if (!identity.permissions.includes('profiles:view')) throw new ConnectionError(403, 'Sem permissão para consultar métricas.');
    const parameters = demographicParameters(audience, timeframe);
    if (!parameters) throw new ConnectionError(400, 'Público ou período demográfico inválido.');
    const connection = (await this.store.list(identity.workspaceId)).find(account => account.username === username && account.status === 'connected' && account.encryptedToken);
    if (!connection) throw new ConnectionError(404, 'Perfil não conectado neste workspace.');
    return this.provider.demographics(connection.instagramId,
      this.vault.decrypt(connection.encryptedToken!, identity.workspaceId, connection.instagramId), parameters.audience, parameters.timeframe);
  }
  async read(identity: Identity, username: string, from: string, to: string, section = 'all') {
    if (!identity.permissions.includes('profiles:view')) throw new ConnectionError(403, 'Sem permissão para consultar métricas.');
    if (!['all', 'totals', 'reach', 'growth'].includes(section)) throw new ConnectionError(400, 'Seção de métricas inválida.');
    const range = insightRange(from, to);
    const connection = (await this.store.list(identity.workspaceId)).find(account => account.username === username && account.status === 'connected' && account.encryptedToken);
    if (!connection) throw new ConnectionError(404, 'Perfil não conectado neste workspace.');
    const key = `${identity.workspaceId}:${connection.instagramId}:${connection.revision}:${from}:${to}:${section}`;
    let pending = this.pending.get(key);
    if (!pending) {
      pending = this.provider.insights(connection.instagramId,
        this.vault.decrypt(connection.encryptedToken!, identity.workspaceId, connection.instagramId), range, section as 'all' | 'totals' | 'reach' | 'growth')
        .then(result => ({ ...result, range: { from, to } })).finally(() => this.pending.delete(key));
      this.pending.set(key, pending);
    }
    return pending;
  }
}
