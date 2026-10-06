import type { Cookie } from 'playwright';

export function parseInstagramDevtoolsCookies(table: string): Cookie[] {
  const cookies: Cookie[] = [];
  for (const line of table.split(/\r?\n/)) {
    const columns = line.split('\t');
    if (columns.length < 5) continue;
    const [name, value, domain, path, expiration] = columns.map((part) => part.trim());
    if (!/^[A-Za-z0-9_.-]+$/.test(name) || !value || !/^\.?instagram\.com$/i.test(domain)) continue;
    const timestamp = Date.parse(expiration);
    cookies.push({
      name,
      value,
      domain,
      path: path || '/',
      expires: Number.isFinite(timestamp) ? Math.floor(timestamp / 1000) : -1,
      httpOnly: ['sessionid', 'rur', 'mid', 'ig_did', 'datr'].includes(name),
      secure: true,
      sameSite: 'Lax',
    });
  }
  if (!cookies.some((cookie) => cookie.name === 'sessionid')) {
    throw new Error('Clipboard has no Instagram sessionid; copy the instagram.com cookie table');
  }
  return cookies;
}
