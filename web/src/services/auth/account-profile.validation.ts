import { z } from 'zod';
import type { AuthContext } from '@/services/workspaces/workspaces.types';
export const initialAccountProfile = (user?: AuthContext['user']) => ({
  firstName: user?.firstName ?? user?.name.trim().split(/\s+/)[0] ?? '',
  lastName: user?.lastName ?? user?.name.trim().split(/\s+/).slice(1).join(' ') ?? '',
  avatarUrl: user?.avatarUrl ?? '', phone: user?.phone ?? '', currentPassword: '', password: '', confirmPassword: '',
});
export type AccountProfileValues = ReturnType<typeof initialAccountProfile>;
export const accountProfileChanged = (values: AccountProfileValues, baseline: AccountProfileValues) =>
  ['firstName', 'lastName', 'phone', 'avatarUrl'].some(key => values[key as keyof AccountProfileValues].trim() !== baseline[key as keyof AccountProfileValues].trim())
  || Boolean(values.currentPassword || values.password || values.confirmPassword);
export const accountProfileSchema = z.object({
  avatarUrl: z.string().regex(/^$|^\/avatars\/(lynx|owl|fox|robot|astronaut)\.webp$/, 'Escolha um avatar disponível.').default(''),
  firstName: z.string().trim().min(1, 'Informe seu nome.').max(100, 'Use até 100 caracteres.'),
  lastName: z.string().trim().max(100, 'Use até 100 caracteres.'), phone: z.string().trim().max(40, 'Use até 40 caracteres.'),
  currentPassword: z.string(), password: z.string(), confirmPassword: z.string(),
}).superRefine((values, context) => {
  if ([values.firstName, values.lastName].filter(Boolean).join(' ').length > 100)
    context.addIssue({ code: 'custom', path: ['lastName'], message: 'Nome e sobrenome devem ter até 100 caracteres juntos.' });
  if (values.currentPassword || values.password || values.confirmPassword) {
    if (!values.currentPassword) context.addIssue({ code: 'custom', path: ['currentPassword'], message: 'Informe sua senha atual.' });
    if (!values.password) context.addIssue({ code: 'custom', path: ['password'], message: 'Informe a nova senha.' });
    if (!values.confirmPassword || values.password !== values.confirmPassword)
      context.addIssue({ code: 'custom', path: ['confirmPassword'], message: 'As senhas devem ser iguais.' });
  }
}).transform(values => ({ firstName: values.firstName, lastName: values.lastName, phone: values.phone, ...(values.avatarUrl ? { avatarUrl: values.avatarUrl } : {}),
  ...(values.password ? { currentPassword: values.currentPassword, password: values.password } : {}) }));
