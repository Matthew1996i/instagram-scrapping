'use client';
import { useEffect, useRef, useState } from 'react';
import { useAppQuery, useSessionMutation } from '@/core/query/use-app-query';
import { checkedActionResult } from '@/core/query/query-client';
import Link from 'next/link';
import { App, Button } from 'antd';
import { useRouter } from 'next/navigation';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { acceptInvitation, previewInvitation } from '@/services/workspaces/workspaces.actions';
import { logout } from '@/services/auth/auth.actions';
export const Invitation = () => {
  const { context } = useWorkspace(), { message } = App.useApp(), router = useRouter();
  const attempted = useRef(false);
  const [token, setToken] = useState(''), [initialized, setInitialized] = useState(false);
  const query = useAppQuery('workspaces', ['invitation', token], async () => checkedActionResult(await previewInvitation(token)), { enabled: initialized, retry: false, gcTime: 0 });
  const details = query.data?.invitation, error = query.error?.message, loading = !initialized || query.isPending;
  const acceptMutation = useSessionMutation('workspaces', acceptInvitation), busy = acceptMutation.isPending;
  const logoutMutation = useSessionMutation('auth', logout);
  useEffect(() => {
    const fragment = window.location.hash.slice(1), saved = fragment || sessionStorage.getItem('radar_invitation') || '';
    if (fragment) { sessionStorage.setItem('radar_invitation', fragment); history.replaceState(null, '', '/workspace-invitation'); }
    setToken(saved);
    setInitialized(true);
  }, []);
  useEffect(() => {
    if (details) sessionStorage.setItem('lince_invitation_email', details.email);
    if (query.isError) sessionStorage.removeItem('radar_invitation');
  }, [details, query.isError]);
  const accept = async () => {
    try {
      const result = await acceptMutation.mutateAsync(token);
      if (result.error) message.error(result.error);
      else { sessionStorage.removeItem('radar_invitation'); sessionStorage.removeItem('lince_invitation_email'); message.success(result.message); router.push('/'); router.refresh(); }
    } catch { message.error('Não foi possível aceitar o convite.'); }
  };
  const matches = context?.user.email.toLowerCase() === details?.email.toLowerCase();
  useEffect(() => { if (matches && details && token && !attempted.current) { attempted.current = true; void accept(); } }, [matches, details, token]);
  return <div className="auth-form-content"><span className="eyebrow">CONVITE PARA WORKSPACE</span>
    <h1>{details ? `Faça parte de ${details.workspaceName}.` : 'Seu próximo espaço.'}</h1>
    {loading ? <p>Verificando seu convite…</p> : error ? <><p role="alert">{error}</p><Link href={context ? '/' : '/login'} className="auth-submit">Voltar</Link></> : details && <>
      <p>Você foi convidado com o e-mail <strong>{details.email}</strong> para acessar os perfis compartilhados.</p>
      {context && matches ? <Button type="primary" block loading={busy} onClick={() => void accept()}>Aceitar convite e acessar</Button> : context ? <>
        <p>Você está conectado como {context.user.email}. Entre com o e-mail do convite para continuar.</p>
        <Button type="primary" block onClick={() => void logoutMutation.mutateAsync().catch(error => message.error(error.message))}>Entrar com outra conta</Button>
      </> : <><p>{details.hasAccount ? 'Sua conta já existe. Entre para aceitar o convite.' : 'Crie sua conta para entrar neste workspace.'}</p>
        <Link className="auth-submit" href={details.hasAccount ? '/login' : '/register'}>{details.hasAccount ? 'Entrar e aceitar convite' : 'Criar conta e acessar'}</Link></>}
      <p className="auth-privacy">Convite válido até {new Date(details.expiresAt).toLocaleDateString('pt-BR')}.</p>
    </>}
  </div>;
};
