'use server';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { iamBase, sessionCookie, sessionToken } from '@/core/auth/session';
import { accountProfileSchema } from './account-profile.validation';

export const saveAccountProfile = async (input: unknown) => {
  const parsed = accountProfileSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    const token = await sessionToken();
    if (!token) return { error: 'Entre na sua conta para atualizar o perfil.' };
    const response = await fetch(`${iamBase()}/auth/me`, { method: 'PATCH', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data) });
    const body = await response.json();
    if (!response.ok) return { error: body.message || 'Não foi possível atualizar seu perfil.' };
    if (body.token && body.expiresAt) (await cookies()).set(sessionCookie, body.token, { httpOnly: true, secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax', path: '/', expires: new Date(body.expiresAt) });
    revalidatePath('/', 'layout');
    return { message: body.message as string };
  } catch { return { error: 'Não foi possível salvar. Tente novamente.' }; }
};
