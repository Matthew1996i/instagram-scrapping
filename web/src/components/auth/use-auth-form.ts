'use client';
import { useActionState, useEffect, useState, type FormEvent, type ChangeEvent } from 'react';
import { App } from 'antd';
import { validateAuth } from '@/services/auth/auth.validation';
import { submitAuth } from '@/services/auth/auth.actions';
import type { AuthMode, AuthState } from '@/services/auth/auth.types';

export function useAuthForm(mode: AuthMode) {
  const [state, action, pending] = useActionState(submitAuth.bind(null, mode), {} as AuthState);
  const [showPassword, setShowPassword] = useState(false), [token, setToken] = useState('');
  const [values, setValues] = useState<Record<string, string>>({ password: '', confirmPassword: '' });
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const { message } = App.useApp();
  useEffect(() => {
    if (state.error) void message.error({ key: 'auth-response', content: state.error });
    if (state.message) void message.success({ key: 'auth-response', content: state.message, duration: 6 });
  }, [state, message]);
  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = event.target; setValues(previous => ({ ...previous, [name]: value }));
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
  return { state, action, pending, showPassword, togglePassword: () => setShowPassword(value => !value), token,
    values, onChange, onSubmit, fieldErrors: { ...state.fieldErrors, ...clientErrors } };
}
