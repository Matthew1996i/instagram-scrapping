'use client';
import { useEffect, useState } from 'react';
import { useAppMutation } from '@/core/query/use-app-query';
import { App } from 'antd';
import { useRouter } from 'next/navigation';
import { useWorkspace } from './workspace-provider';
import { accountProfileChanged, accountProfileSchema, initialAccountProfile, type AccountProfileValues } from '@/services/auth/account-profile.validation';
import { saveAccountProfile } from '@/services/auth/account-profile.actions';

export const useAccountProfile = (open: boolean) => {
  const { context } = useWorkspace(), { message } = App.useApp(), router = useRouter();
  const user = context?.user, baseline = initialAccountProfile(user);
  const [values, setValues] = useState(baseline), [editing, setEditing] = useState(false), [passwordEditing, setPasswordEditing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useAppMutation('account', saveAccountProfile, ['account', 'workspaces']);
  const busy = mutation.isPending;
  useEffect(() => {
    if (open) { setValues(initialAccountProfile(user)); setEditing(false); setPasswordEditing(false); setErrors({}); }
  }, [open, user?.name, user?.firstName, user?.lastName, user?.phone, user?.avatarUrl]);
  const change = (key: keyof AccountProfileValues, value: string) => { setValues(previous => ({ ...previous, [key]: value })); setErrors(previous => ({ ...previous, [key]: '' })); };
  const toggleEditing = () => {
    if (editing) setValues(previous => ({ ...previous, firstName: baseline.firstName, lastName: baseline.lastName, phone: baseline.phone }));
    setEditing(!editing); setErrors({});
  };
  const togglePasswordEditing = () => {
    setPasswordEditing(!passwordEditing);
    if (passwordEditing) setValues(previous => ({ ...previous, currentPassword: '', password: '', confirmPassword: '' }));
    setErrors({});
  };
  const save = async () => {
    const parsed = accountProfileSchema.safeParse(values);
    if (!parsed.success) { setErrors(Object.fromEntries(parsed.error.issues.map(issue => [String(issue.path[0]), issue.message]))); return; }
    try {
      const result = await mutation.mutateAsync(values);
      if (result.error) message.error(result.error);
      else { message.success(result.message); setValues(previous => ({ ...previous, currentPassword: '', password: '', confirmPassword: '' })); setEditing(false); setPasswordEditing(false); router.refresh(); }
    } catch { message.error('Não foi possível salvar. Tente novamente.'); }
  };
  return { user, workspace: context?.workspace, values, editing, passwordEditing, busy, errors, change, toggleEditing, togglePasswordEditing, save,
    dirty: accountProfileChanged(values, baseline) };
};
