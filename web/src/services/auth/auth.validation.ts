import { z } from 'zod';
import type { AuthMode } from './auth.types';

const email = z.string().trim().toLowerCase().max(254, 'Use até 254 caracteres.').email('Informe um e-mail válido.');
const password = z.string().min(1, 'Informe sua senha.');
const confirmation = { password, confirmPassword: z.string() };
const samePassword = (value: { password: string; confirmPassword: string }) => value.password === value.confirmPassword;
export const authSchemas = {
  login: z.object({ email, password }),
  register: z.object({ name: z.string().trim().min(1, 'Informe seu nome.').max(100, 'Use até 100 caracteres.'), email, ...confirmation })
    .refine(samePassword, { path: ['confirmPassword'], message: 'As senhas precisam ser iguais.' }),
  'forgot-password': z.object({ email }),
  'reset-password': z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Abra um link de recuperação válido.'), ...confirmation })
    .refine(samePassword, { path: ['confirmPassword'], message: 'As senhas precisam ser iguais.' }),
};
export const validateAuth = (mode: AuthMode, input: unknown) => {
  const result = authSchemas[mode].safeParse(input);
  if (result.success) return { data: result.data, fieldErrors: {} as Record<string, string> };
  const fieldErrors: Record<string, string> = {};
  for (const issue of result.error.issues) { const field = String(issue.path[0]); fieldErrors[field] ??= issue.message; }
  return { fieldErrors };
};
