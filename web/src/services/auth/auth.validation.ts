import { z } from 'zod';
import type { AuthMode } from './auth.types';

export const passwordRules = [
  { id: 'length', label: 'De 12 a 128 caracteres', test: (value: string) => value.length >= 12 && value.length <= 128 },
  { id: 'upper', label: 'Uma letra maiúscula', test: (value: string) => /\p{Lu}/u.test(value) },
  { id: 'lower', label: 'Uma letra minúscula', test: (value: string) => /\p{Ll}/u.test(value) },
  { id: 'number', label: 'Um número', test: (value: string) => /\p{Nd}/u.test(value) },
  { id: 'symbol', label: 'Um símbolo (como !, @ ou #)', test: (value: string) => /[^\p{L}\p{N}\s]/u.test(value) },
] as const;
const email = z.string().trim().toLowerCase().max(254, 'Use até 254 caracteres.').email('Informe um e-mail válido.');
const password = z.string().min(12, 'Use pelo menos 12 caracteres.').max(128, 'Use até 128 caracteres.');
const newPassword = password.superRefine((value, context) => {
  for (const rule of passwordRules.slice(1)) if (!rule.test(value)) context.addIssue({ code: 'custom', message: `Inclua ${rule.label.toLowerCase()}.` });
});
const confirmation = { password: newPassword, confirmPassword: z.string() };
const samePassword = (value: { password: string; confirmPassword: string }) => value.password === value.confirmPassword;
export const authSchemas = {
  login: z.object({ email, password }),
  register: z.object({ name: z.string().trim().min(1, 'Informe seu nome.').max(100, 'Use até 100 caracteres.'), email, ...confirmation })
    .refine(samePassword, { path: ['confirmPassword'], message: 'As senhas precisam ser iguais.' }),
  'forgot-password': z.object({ email }),
  'reset-password': z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Abra um link de recuperação válido.'), ...confirmation })
    .refine(samePassword, { path: ['confirmPassword'], message: 'As senhas precisam ser iguais.' }),
};
export function validateAuth(mode: AuthMode, input: unknown) {
  const result = authSchemas[mode].safeParse(input);
  if (result.success) return { data: result.data, fieldErrors: {} as Record<string, string> };
  const fieldErrors: Record<string, string> = {};
  for (const issue of result.error.issues) { const field = String(issue.path[0]); fieldErrors[field] ??= issue.message; }
  return { fieldErrors };
}
