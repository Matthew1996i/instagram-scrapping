'use client';
import { useEffect, useState, type FormEvent, type ChangeEvent } from 'react';
import { App } from 'antd';
import { useSessionMutation } from '@/core/query/use-app-query';
import { validateAuth } from '@/services/auth/auth.validation';
import { submitAuth } from '@/services/auth/auth.actions';
import type { AuthMode, AuthState } from '@/services/auth/auth.types';

export const useAuthForm = (mode: AuthMode) => {
  const [state, setState] = useState<AuthState>({});
  const mutation = useSessionMutation('auth', (form: FormData) => submitAuth(mode, {}, form));
  const pending = mutation.isPending;
  const action = async (form: FormData) => {
    try { setState(await mutation.mutateAsync(form)); }
    catch (error) { if (error instanceof Error && error.message.includes('NEXT_REDIRECT')) throw error; setState({ error: error instanceof Error ? error.message : 'Não foi possível concluir a solicitação.' }); }
  };
  const [showPassword, setShowPassword] = useState(false), [token, setToken] = useState('');
  const [invitedEmail, setInvitedEmail] = useState('');
  useEffect(() => { if (mode === 'login' || mode === 'register') setInvitedEmail(sessionStorage.getItem('lince_invitation_email') || ''); }, [mode]);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const { message } = App.useApp();
  useEffect(() => {
    if (state.error) void message.error({ key: 'auth-response', content: state.error });
    if (state.message) void message.success({ key: 'auth-response', content: state.message, duration: 6 });
  }, [state, message]);
  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const { name } = event.target;
    setClientErrors(previous => ({ ...previous, [name]: '' }));
  };
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    const parsed = validateAuth(mode, Object.fromEntries(new FormData(event.currentTarget)));
    setClientErrors(parsed.fieldErrors);
    if (!parsed.data) event.preventDefault();
  };
  useEffect(() => {
    if (mode === 'reset-password') {
      const fragment = window.location.hash.slice(1);
      if (fragment) {
        setToken(fragment);
        window.history.replaceState(null, '', window.location.pathname);
      }
    }
  }, [mode]);
  return { invitedEmail, state, action, pending, showPassword, togglePassword: () => setShowPassword(value => !value), token,
    onChange, onSubmit, fieldErrors: { ...state.fieldErrors, ...clientErrors } };
};
