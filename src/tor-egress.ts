import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { logger } from './logging';
import type { BrowserContext } from 'playwright';

export type TorOptions = { proxyServer: string; controlUrl: string; tokenFile: string; mode?: 'fallback' | 'always' };

export function torOptions(index: number, env: NodeJS.ProcessEnv = process.env): TorOptions | undefined {
  if (env.TOR_ENABLED && !['true', 'false'].includes(env.TOR_ENABLED)) throw new Error('Invalid TOR_ENABLED');
  if (!env.TOR_LOGIN_INDEX && env.TOR_ENABLED !== 'true') return undefined;
  const mode = env.TOR_MODE || (env.TOR_LOGIN_INDEX ? 'always' : 'fallback');
  if (mode !== 'fallback' && mode !== 'always') throw new Error('Invalid TOR_MODE');
  if (env.TOR_LOGIN_INDEX) {
    const selected = Number(env.TOR_LOGIN_INDEX);
    if (!Number.isSafeInteger(selected) || selected < 1) throw new Error('Invalid TOR_LOGIN_INDEX');
    if (selected !== index) return undefined;
  }
  const proxyServer = env.TOR_PROXY_URL || 'http://127.0.0.1:9080';
  const controlUrl = env.TOR_CONTROL_URL || 'http://127.0.0.1:9081';
  for (const value of [proxyServer, controlUrl]) {
    const url = new URL(value);
    if (url.protocol !== 'http:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
      throw new Error('Tor endpoints must be HTTP origins without credentials');
  }
  return { proxyServer, controlUrl, tokenFile: resolve(env.TOR_TOKEN_FILE || './data/tor/gateway.token'), mode };
}

// Validate the browser's own proxy route, not only the gateway control service.
// This page receives no Instagram cookies because it uses a different origin.
export async function verifyTorBrowser(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  try {
    const response = await page.goto('https://check.torproject.org/api/ip', {
      waitUntil: 'domcontentloaded', timeout: 45_000,
    });
    const route = JSON.parse(await page.locator('body').innerText());
    if (!response?.ok() || route.IsTor !== true) throw new Error('tor_browser_route_unverified');
  } catch {
    throw new Error('tor_browser_route_unverified');
  } finally { await page.close().catch(() => undefined); }
}

export class TorEgress {
  constructor(private readonly options: TorOptions, private readonly login: number,
    private readonly send = fetch) {}

  private async call(path: string, method: string) {
    const token = (await readFile(this.options.tokenFile, 'utf8')).trim();
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('tor_control_token_invalid');
    const response = await this.send(new URL(path, this.options.controlUrl), {
      method, headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(50_000),
      redirect: 'error',
    });
    const result = await response.json() as { changed?: boolean; exitIp?: string; isTor?: boolean; error?: string };
    return { ok: response.ok, status: response.status, ...result };
  }

  async verify() {
    const result = await this.call('/egress', 'GET');
    if (!result.ok || result.isTor !== true || !result.exitIp) throw new Error('tor_egress_unavailable');
    logger().info({ event: 'tor_egress_verified', login: this.login, exitIp: result.exitIp }, 'tor_egress_verified');
    return result;
  }

  async rotate() {
    try {
      const result = await this.call('/rotate', 'POST');
      logger().warn({ event: 'tor_rotation_result', login: this.login, changed: result.changed === true,
        status: result.status, exitIp: result.exitIp }, 'tor_rotation_result');
      return result.ok && result.changed === true;
    } catch {
      logger().warn({ event: 'tor_rotation_unavailable', login: this.login }, 'tor_rotation_unavailable');
      return false;
    }
  }
}
