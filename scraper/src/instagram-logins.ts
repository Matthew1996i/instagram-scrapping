import { createHash } from 'node:crypto';
import { extname, join } from 'node:path';
import { authException } from './auth-errors';
import { sessionOptions } from './instagram-session';
import { torOptions } from './tor-egress';

export function configuredLogins(env: NodeJS.ProcessEnv = process.env) {
  const emails = (env.EMAIL || '').split(',').map(value => value.trim());
  const passwords = (env.SENHA || '').split(',').map(value => value.trim());
  if (emails.length !== passwords.length || emails.length > 1 &&
      (emails.some(value => !value) || passwords.some(value => !value)))
    throw new Error('EMAIL and SENHA must contain the same number of non-empty comma-separated entries');
  if (new Set(emails.map(value => value.toLowerCase())).size !== emails.length)
    throw new Error('EMAIL contains duplicate logins');
  if (env.TOR_LOGIN_INDEX && Number(env.TOR_LOGIN_INDEX) > emails.length)
    throw new Error('TOR_LOGIN_INDEX must refer to a configured login');
  const primary = sessionOptions({ ...env, EMAIL: emails[0], SENHA: passwords[0] });
  return emails.map((email, index) => {
    const tor = torOptions(index + 1, env);
    const transport = { tor, proxy: tor?.mode === 'always' ? { server: tor.proxyServer } : undefined };
    if (!index) return { ...primary, ...transport };
    const suffix = createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 16);
    const extension = extname(primary.sessionFile);
    const stem = extension ? primary.sessionFile.slice(0, -extension.length) : primary.sessionFile;
    return { ...primary, ...transport, email, password: passwords[index],
      sessionFile: `${stem}.login-${suffix}.json`, profileDir: join(primary.profileDir, 'accounts', suffix),
      legacyProfileDir: `${primary.profileDir}-login-${suffix}` };
  });
}

export type LoginAvailability = { state: string; nextRetryAt: string | null; lastError: string | null };
export function loginAvailable(status: LoginAvailability, priority: 'collection' | 'metrics', now = Date.now()) {
  const expiredCooldown = status.state === 'cooldown' && !!status.nextRetryAt && Date.parse(status.nextRetryAt) <= now;
  return !['blocked', 'closed', 'unavailable', 'authenticating'].includes(status.state) &&
    (status.state !== 'cooldown' || expiredCooldown) &&
    (!status.nextRetryAt || Date.parse(status.nextRetryAt) <= now) &&
    (status.state !== 'recovering' || priority === 'metrics');
}

export class LoginRotation {
  private next = 0;
  get active() { return this.next; }
  choose(statuses: LoginAvailability[], priority: 'collection' | 'metrics', now = Date.now()) {
    // A second task waits behind the active session's serialized login.
    if (statuses[this.next]?.state === 'authenticating' &&
        (!statuses[this.next].nextRetryAt || Date.parse(statuses[this.next].nextRetryAt!) <= now)) return this.next;
    for (let offset = 0; offset < statuses.length; offset++) {
      const index = (this.next + offset) % statuses.length;
      if (!loginAvailable(statuses[index], priority, now)) continue;
      this.next = index;
      return index;
    }
    const deadlines = statuses.map(status => Date.parse(status.nextRetryAt || '')).filter(at => at > now);
    throw authException('instagram_logins_unavailable', undefined,
      new Date(deadlines.length ? Math.min(...deadlines) : now + 60_000).toISOString());
  }
}

export function selectedLogin(env: NodeJS.ProcessEnv = process.env) {
  const index = Number(env.LOGIN_INDEX || '1');
  const logins = configuredLogins(env);
  if (!Number.isSafeInteger(index) || index < 1 || index > logins.length)
    throw new Error('LOGIN_INDEX must refer to a configured login (starting at 1)');
  return { index, options: logins[index - 1] };
}
