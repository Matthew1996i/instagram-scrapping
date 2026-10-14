import 'server-only';
import { iamBase } from '@/core/auth/session';

export async function authRequest<T>(path: string, body: unknown): Promise<T> {
  let response: Response;
  try { response = await fetch(`${iamBase()}/auth/${path}`, { method: 'POST', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) }); }
  catch { throw new Error('Não foi possível conectar. Tente novamente em instantes.'); }
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Não foi possível concluir a solicitação.');
  return result as T;
}
