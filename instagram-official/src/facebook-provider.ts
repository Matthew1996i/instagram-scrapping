import { ConnectionError, type AuthorizedAccount, type Provider } from './types';
import type { OfficialProfile } from './profile-types';
import type { MetaSettings } from './meta-provider';
import { grantedPages } from './facebook-page-access';
type Page = { id: string; name?: string; instagram_business_account?: { id: string; username: string; name?: string } };
export class FacebookProvider implements Provider {
  readonly configured: boolean;
  constructor(private readonly settings: MetaSettings, private readonly request: typeof fetch = fetch) {
    this.configured = !!(settings.appId && settings.appSecret && settings.redirectUri && /^v\d+\.\d+$/.test(settings.version));
  }
  authorizationUrl(state: string) {
    const url = new URL(`https://www.facebook.com/${this.settings.version}/dialog/oauth`);
    url.search = new URLSearchParams({ client_id: this.settings.appId, redirect_uri: this.settings.redirectUri, state, response_type: 'code',
      scope: 'instagram_basic,instagram_manage_insights,pages_show_list,pages_read_engagement' }).toString();
    return url.toString();
  }
  private async read<Result>(path: string, parameters: Record<string, string>, token?: string): Promise<Result> {
    const url = new URL(`https://graph.facebook.com/${this.settings.version}/${path}`); url.search = new URLSearchParams(parameters).toString();
    let response: Response;
    try { response = await this.request(url, { headers: token ? { authorization: `Bearer ${token}` } : {}, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000) }); }
    catch { throw new ConnectionError(502, 'Não foi possível consultar a Meta.'); }
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: { code?: number } };
      if (body.error?.code === 190) throw new ConnectionError(403, 'Renove a autorização de Monitoramento em Seus perfis.');
      throw new ConnectionError(response.status === 429 ? 429 : 422, 'A Meta não permitiu consultar este perfil. Verifique a autorização de Monitoramento e se o perfil é profissional e público.');
    }
    return response.json() as Promise<Result>;
  }
  async exchange(code: string): Promise<AuthorizedAccount[]> {
    const credentials = { client_id: this.settings.appId, client_secret: this.settings.appSecret };
    const short = await this.read<{ access_token?: string }>('oauth/access_token', { ...credentials, redirect_uri: this.settings.redirectUri, code });
    if (!short.access_token) throw new ConnectionError(502, 'A Meta não retornou uma autorização válida.');
    const long = await this.read<{ access_token?: string }>('oauth/access_token', { ...credentials, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token });
    if (!long.access_token) throw new ConnectionError(502, 'A Meta não retornou uma autorização duradoura.');
    const accounts: AuthorizedAccount[] = [];
    let after: string | undefined;
    let pageCount = 0;
    for (let page = 0; page < 10; page++) {
      const result: { data?: Page[]; paging?: { next?: string; cursors?: { after?: string } } } = await this.read('me/accounts', {
        fields: 'id,name,instagram_business_account{id,username,name}', limit: '100', ...(after ? { after } : {}),
      }, long.access_token);
      pageCount += result.data?.length || 0;
      for (const entry of result.data || []) {
        const instagram = entry.instagram_business_account;
        if (!instagram || !/^\d+$/.test(instagram.id) || !/^[a-zA-Z0-9._]{1,30}$/.test(instagram.username)) continue;
        accounts.push({ instagramId: instagram.id, username: instagram.username.toLowerCase(), name: instagram.name || instagram.username,
          pageId: entry.id, pageName: entry.name || '', token: long.access_token });
      }
      if (!result.paging?.next) {
        if (!accounts.length) {
          const explicit = await grantedPages(this.read.bind(this), long.access_token, this.settings.appId, this.settings.appSecret);
          for (const page of explicit) {
            const account = page.instagram_business_account;
            if (account && /^\d+$/.test(account.id) && /^[a-zA-Z0-9._]{1,30}$/.test(account.username)) accounts.push({ instagramId: account.id, username: account.username.toLowerCase(), name: account.name || account.username, pageId: page.id, pageName: page.name || '', token: long.access_token });
          }
          if (accounts.length) return accounts;
          const permissions = await this.read<{ data?: Array<{ permission: string; status: string }> }>('me/permissions', {}, long.access_token);
          const granted = new Set(permissions.data?.filter(item => item.status === 'granted').map(item => item.permission));
          const missing = ['pages_show_list', 'pages_read_engagement', 'instagram_basic'].filter(permission => !granted.has(permission));
          console.info(JSON.stringify({ event: 'monitoring_page_access', pages: pageCount, eligibleAccounts: 0, missingPermissions: missing }));
          const reason = missing.length ? 'page_permissions_required' : pageCount ? 'page_instagram_unavailable' : 'no_pages_returned';
          throw new ConnectionError(400, 'A Meta não disponibilizou a Página e a conta profissional nesta autorização.', reason, true);
        }
        return accounts;
      }
      after = result.paging.cursors?.after;
      if (!after) break;
    }
    throw new ConnectionError(422, 'Não foi possível listar todas as Páginas autorizadas. Selecione apenas a Página da conta desejada.');
  }
  async discover(username: string, token: string, callerId: string): Promise<OfficialProfile> {
    if (!this.configured) throw new ConnectionError(503, 'A autorização de Monitoramento ainda não foi configurada.');
    if (!/^[a-z0-9._]{1,30}$/.test(username) || !/^\d+$/.test(callerId)) throw new ConnectionError(400, 'Perfil inválido.');
    const fields = `business_discovery.username(${username}){id,username,name,biography,website,profile_picture_url,followers_count,follows_count,media_count,media.limit(25){id,media_type,media_url,thumbnail_url,permalink,timestamp,caption,like_count,comments_count,children{id,media_type,media_url,thumbnail_url}}}`;
    const result = await this.read<{ business_discovery?: OfficialProfile }>(callerId, { fields }, token);
    const profile = result.business_discovery;
    if (!profile || !/^\d+$/.test(profile.id) || profile.username.toLowerCase() !== username)
      throw new ConnectionError(422, 'A Meta não confirmou este perfil profissional.');
    return profile;
  }
}
