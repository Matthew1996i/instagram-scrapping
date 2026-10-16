import { insightPeriod } from './insight-period';
import { readOfficialComments } from './official-comments';
import { readStories } from './story-insights';
import { demographicBreakdowns, mapDemographicSegments, type AudienceDemographics, type Audience, type DemographicTimeframe, type DemographicResponse } from './audience-demographics';
import { dailyFollowerGrowth } from './daily-follower-growth';
import { mapFollowerGrowth, type GrowthResponse } from './follower-growth';
import { ConnectionError, type AuthorizedAccount, type Provider } from './types';
import { insightMetrics, mapInsights, type InsightResponse } from './account-insights';
import type { OfficialProfile } from './profile-types';

export type MetaSettings = { appId: string; appSecret: string; redirectUri: string; version: string };
type Token = { access_token?: string; user_id?: string | number; data?: Token[] };
type InstagramIdentity = { id?: string; user_id?: string; username?: string; name?: string };

export class MetaProvider implements Provider {
  readonly configured: boolean;
  constructor(private readonly settings: MetaSettings, private readonly request: typeof fetch = fetch) {
    this.configured = !!(settings.appId && settings.appSecret && settings.redirectUri && /^v\d+\.\d+$/.test(settings.version));
    if (settings.redirectUri) {
      const redirect = new URL(settings.redirectUri);
      if (redirect.protocol !== 'https:' && !(redirect.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(redirect.hostname)))
        throw new Error('META_REDIRECT_URI must use HTTPS or localhost');
      if (redirect.username || redirect.password || redirect.hash || redirect.search) throw new Error('Invalid META_REDIRECT_URI');
    }
  }
  authorizationUrl(state: string) {
    const url = new URL('https://www.instagram.com/oauth/authorize');
    url.search = new URLSearchParams({ client_id: this.settings.appId, redirect_uri: this.settings.redirectUri,
      response_type: 'code', state, scope: 'instagram_business_basic,instagram_business_manage_insights,instagram_business_manage_comments', enable_fb_login: '0' }).toString();
    return url.toString();
  }
  private async read<Result>(url: URL, options: RequestInit = {}): Promise<Result> {
    let response: Response;
    try { response = await this.request(url, { ...options, signal: options.signal || AbortSignal.timeout(20_000), redirect: 'error', cache: 'no-store' }); }
    catch { throw new ConnectionError(502, 'Não foi possível conectar ao Instagram. Tente novamente.'); }
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { error?: { code?: number } } | null;
      if ([10, 200].includes(error?.error?.code || 0)) throw new ConnectionError(403, 'Autorize os insights do Instagram para consultar estas métricas.');
      throw new ConnectionError(response.status === 429 ? 429 : 502,
        response.status === 429 ? 'Limite temporário do Instagram. Aguarde e tente novamente.' : 'O Instagram não concluiu a autorização. Verifique a configuração e tente conectar novamente.');
    }
    try { return await response.json() as Result; }
    catch { throw new ConnectionError(502, 'O Instagram retornou uma resposta inválida.'); }
  }
  private async graph<Result>(path: string, parameters: Record<string, string>, token: string, signal?: AbortSignal): Promise<Result> {
    const url = new URL(`https://graph.instagram.com/${this.settings.version}/${path}`);
    url.search = new URLSearchParams(parameters).toString();
    return this.read<Result>(url, { signal, headers: { Authorization: `Bearer ${token}` } });
  }
  async exchange(code: string): Promise<AuthorizedAccount[]> {
    const response = await this.read<Token>(new URL('https://api.instagram.com/oauth/access_token'), {
      method: 'POST', body: new URLSearchParams({ client_id: this.settings.appId, client_secret: this.settings.appSecret,
        grant_type: 'authorization_code', redirect_uri: this.settings.redirectUri, code }),
    });
    if (response.data && (response.access_token || response.data.length !== 1))
      throw new ConnectionError(502, 'O Instagram retornou uma autorização ambígua.');
    const short = response.data?.[0] ?? response;
    if (!short.access_token) throw new ConnectionError(502, 'O Instagram não retornou a autorização.');
    const exchange = new URL('https://graph.instagram.com/access_token');
    exchange.search = new URLSearchParams({ grant_type: 'ig_exchange_token', client_secret: this.settings.appSecret, access_token: short.access_token }).toString();
    const long = await this.read<Token>(exchange);
    if (!long.access_token) throw new ConnectionError(502, 'O Instagram não retornou uma autorização duradoura.');
    const account = await this.graph<InstagramIdentity>('me', { fields: 'user_id,username,name' }, long.access_token);
    const instagramId = String(account.user_id || account.id || '');
    if (!/^\d+$/.test(instagramId) || !account.username || !/^[a-zA-Z0-9._]{1,30}$/.test(account.username))
      throw new ConnectionError(502, 'O Instagram não retornou os dados da conta profissional.');
    return [{ instagramId, username: account.username, name: account.name || account.username,
      pageId: '', pageName: '', token: long.access_token }];
  }
  insights(callerId: string, token: string, range: { since: string; until: string }, section: 'all' | 'totals' | 'reach' | 'growth' = 'all') {
    return insightPeriod(range, window => this.insightWindow(callerId, token, window, section));
  }
  private async insightWindow(callerId: string, token: string, range: { since: string; until: string }, section: 'all' | 'totals' | 'reach' | 'growth') {
    if (!/^\d+$/.test(callerId)) throw new ConnectionError(400, 'Conta inválida.');
    try {
      const totals = section === 'all' || section === 'totals' ? await this.graph<InsightResponse>(`${callerId}/insights`, { ...range, period: 'day',
        metric: insightMetrics.join(','), metric_type: 'total_value' }, token) : {};
      const series = section === 'all' || section === 'reach' ? await this.graph<InsightResponse>(`${callerId}/insights`, { ...range, period: 'day',
        metric: 'reach', metric_type: 'time_series' }, token).catch(error => { if (section === 'reach') throw error; return {}; }) : {};
      const growth = section === 'all' || section === 'growth' ? await this.graph<GrowthResponse>(`${callerId}/insights`, { ...range, period: 'day',
        metric: 'follows_and_unfollows', metric_type: 'total_value', breakdown: 'follow_type' }, token).catch(error => { if (section === 'growth') throw error; return {}; }) : {};
      const mappedGrowth = mapFollowerGrowth(growth);
      const dailyGrowth = await dailyFollowerGrowth(range, mappedGrowth, (window, signal) =>
        this.graph<GrowthResponse>(`${callerId}/insights`, { ...window, period: 'day', metric: 'follows_and_unfollows',
          metric_type: 'total_value', breakdown: 'follow_type' }, token, signal));
      return { ...mapInsights(totals, series), growth: mappedGrowth, dailyGrowth };
    } catch (error) { return mapInsights({}, {}, error instanceof ConnectionError && error.status === 403 ? 'permission_required' : 'unavailable'); }
  }
  async demographics(callerId: string, token: string, audience: Audience, timeframe: DemographicTimeframe): Promise<AudienceDemographics> {
    const metric = audience === 'engaged' ? 'engaged_audience_demographics' : 'follower_demographics';
    const signal = AbortSignal.timeout(20_000);
    const results = await Promise.all(demographicBreakdowns.map(async dimension => {
      try {
        const response = await this.graph<DemographicResponse>(`${callerId}/insights`, {
          metric, period: 'lifetime', metric_type: 'total_value', breakdown: dimension, timeframe,
        }, token, signal);
        return { dimension, segments: mapDemographicSegments(response, metric, dimension), permissionRequired: false };
      } catch (error) { return { dimension, segments: [], permissionRequired: error instanceof ConnectionError && error.status === 403 }; }
    }));
    return { audience, timeframe, fetchedAt: new Date().toISOString(),
      status: results.some(result => result.segments.length) ? 'available' : results.every(result => result.permissionRequired) ? 'permission_required' : 'unavailable',
      segments: Object.fromEntries(results.map(result => [result.dimension, result.segments])) as AudienceDemographics['segments'] };
  }
  comments(instagramId: string, token: string, from: number, to: number) {
    return readOfficialComments((path, parameters, signal) => this.graph(path, parameters, token, signal), instagramId, from, to);
  }
  stories(instagramId: string, token: string) {
    return readStories((path, parameters, signal) => this.graph(path, parameters, token, signal), instagramId);
  }
  async discover(username: string, token: string, callerId: string): Promise<OfficialProfile> {
    if (!/^[a-z0-9._]{1,30}$/.test(username) || !/^\d+$/.test(callerId)) throw new ConnectionError(400, 'Usuário inválido.');
    const fields = 'user_id,username,name,biography,website,profile_picture_url,followers_count,follows_count,media_count,' +
      'media.limit(25){id,media_type,media_url,thumbnail_url,permalink,timestamp,caption,like_count,comments_count,children{id,media_type,media_url,thumbnail_url}}';
    const result = await this.graph<OfficialProfile & { user_id?: string }>('me', { fields }, token);
    if (result.username?.toLowerCase() !== username || String(result.user_id || result.id) !== callerId)
      throw new ConnectionError(422, 'O login direto permite consultar as contas profissionais conectadas. Conecte este perfil para usar a API oficial.');
    return { ...result, id: result.user_id || result.id };
  }
}
