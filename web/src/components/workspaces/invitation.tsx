'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { App, Button } from 'antd';
import { useRouter } from 'next/navigation';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { acceptInvitation } from '@/services/workspaces/workspaces.actions';
export function Invitation() {
  const { context } = useWorkspace(), { message } = App.useApp(), router = useRouter();
  const [token, setToken] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { const fragment = window.location.hash.slice(1);
    if (fragment) { sessionStorage.setItem('radar_invitation', fragment); history.replaceState(null, '', '/workspace-invitation'); }
    setToken(fragment || sessionStorage.getItem('radar_invitation') || ''); }, []);
  async function accept() { setBusy(true); try { const result = await acceptInvitation(token);
    if (result.error) message.error(result.error); else { sessionStorage.removeItem('radar_invitation'); message.success(result.message); router.push('/'); router.refresh(); }
  } catch { message.error('Não foi possível aceitar o convite.'); } finally { setBusy(false); } }
  return <div className="workspace-management"><h1>Convite para workspace</h1><p>Entre com o e-mail que recebeu o convite para acessar os perfis compartilhados.</p>
    {context ? <Button type="primary" loading={busy} disabled={!token} onClick={accept}>Aceitar convite</Button> : <p><Link href="/login">Entrar</Link> ou <Link href="/register">criar conta</Link>. Depois, volte a esta página para aceitar o convite.</p>}
    {!token && <p>Abra o link recebido por e-mail.</p>}</div>;
}
