'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { iamBase, sessionCookie, sessionToken } from '@/core/auth/session';
import { authRequest } from './auth.service';
import type { AuthMode, AuthSession, AuthState } from './auth.types';
import { validateAuth } from './auth.validation';

export async function submitAuth(mode: AuthMode, _state: AuthState, form: FormData): Promise<AuthState> {
  let session: AuthSession | undefined;
  try {
    if (!['login', 'register', 'forgot-password', 'reset-password'].includes(mode)) throw new Error('Solicitação inválida.');
    const parsed = validateAuth(mode, Object.fromEntries(form));
    if (!parsed.data) return { fieldErrors: parsed.fieldErrors };
    if (mode === 'forgot-password' || mode === 'reset-password') {
      const result = await authRequest<{ message: string }>(mode, parsed.data);
      if (mode === 'reset-password') (await cookies()).delete(sessionCookie);
      return { message: result.message };
    }
    session = await authRequest<AuthSession>(mode, parsed.data);
  } catch (error) { return { error: error instanceof Error ? error.message : 'Tente novamente.' }; }
  (await cookies()).set(sessionCookie, session.token, { httpOnly: true, secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax', path: '/', expires: new Date(session.expiresAt) });
  (await cookies()).delete('radar_workspace');
  redirect('/');
}
export async function logout() {
  const token = await sessionToken();
  if (token) {
    const response = await fetch(`${iamBase()}/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${token}` },
      cache: 'no-store', signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (!response.ok && response.status !== 401) throw new Error('Não foi possível encerrar a sessão. Tente novamente.');
  }
  (await cookies()).delete(sessionCookie);
  (await cookies()).delete('radar_workspace');
  redirect('/login');
}
