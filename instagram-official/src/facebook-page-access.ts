import { ConnectionError } from './types';
export type FacebookPage = { id: string; name?: string; instagram_business_account?: { id: string; username: string; name?: string } };
export type FacebookRead = <Result>(path: string, parameters: Record<string, string>, token?: string) => Promise<Result>;
type DebugData = { app_id?: string; is_valid?: boolean; type?: string; granular_scopes?: Array<{ scope: string; target_ids?: string[] }> };
/** Only inspect assets explicitly granted to this app; never guess or accept caller-supplied Page IDs. */
export async function grantedPages(read: FacebookRead, token: string, appId: string, appSecret: string): Promise<FacebookPage[]> {
  const result = await read<{ data?: DebugData }>('debug_token', { input_token: token }, `${appId}|${appSecret}`);
  const data = result.data;
  if (!data?.is_valid || String(data.app_id) !== appId) throw new ConnectionError(403, 'A autorização não pertence a este aplicativo.', 'meta_authorization_failed', true);
  const targets = (scope: string) => new Set(data.granular_scopes?.find(item => item.scope === scope)?.target_ids?.filter(id => /^\d+$/.test(id)) || []);
  const listed = targets('pages_show_list'), readable = targets('pages_read_engagement');
  const ids = [...listed].filter(id => readable.has(id));
  console.info(JSON.stringify({ event: 'monitoring_granular_access', tokenType: ['USER', 'SYSTEM_USER', 'PAGE'].includes(data.type || '') ? data.type : 'other', listedPages: listed.size, readablePages: readable.size, sharedPages: ids.length }));
  if (ids.length > 20) throw new ConnectionError(422, 'Selecione até 20 Páginas para esta autorização.');
  const pages: FacebookPage[] = [];
  for (const id of ids) {
    try {
      const page = await read<FacebookPage>(id, { fields: 'id,name,instagram_business_account{id,username,name}' }, token);
      if (page.id === id) pages.push(page);
    } catch { /* A grant may refer to an asset no longer accessible. Never substitute another asset. */ }
  }
  console.info(JSON.stringify({ event: 'monitoring_granular_pages', readablePages: pages.length, linkedInstagramAccounts: pages.filter(page => page.instagram_business_account).length }));
  return pages;
}
