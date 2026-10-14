import { positiveInteger } from './config';
export type LoginRole = 'metadata' | 'discovery' | 'comments';
export function preferredLogin(role: LoginRole, total: number) {
  const defaults = { metadata: 1, discovery: 2, comments: 3 };
  const key = `LOGIN_${role.toUpperCase()}_INDEX`;
  const index = positiveInteger(process.env[key], Math.min(defaults[role], Math.max(1, total)), key);
  if (index > total) throw new Error(`${key} must refer to a configured login`);
  return index - 1;
}
