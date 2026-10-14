'use client';
import { useState } from 'react';
import { App, Avatar, Tooltip } from 'antd';
import { LogOut, UsersRound } from 'lucide-react';
import { useWorkspace } from './workspace-provider';
import { WorkspaceSwitcher } from './workspace-switcher';
import { logout } from '@/services/auth/auth.actions';
export const AccountFooter = () => {
  const { context } = useWorkspace(), { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const user = context?.user;
  const leave = async () => {
    setBusy(true);
    try { await logout(); }
    catch (error) { if (error instanceof Error && error.message.includes('NEXT_REDIRECT')) throw error; message.error('Não foi possível sair da conta.'); }
    finally { setBusy(false); }
  };
  const initials = user?.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return <footer className="sidebar-account"><div className="sidebar-account-panel"><WorkspaceSwitcher /><div className="sidebar-account-person">
    <div className="account-menu-trigger account-summary" title={`${user?.name || 'Minha conta'} · ${user?.email || ''}`}>
      <Avatar size={24} src={user?.avatarUrl} className="account-avatar">{initials || <UsersRound size={18} />}</Avatar>
      <span className="account-menu-text"><strong>{user?.name || 'Minha conta'}</strong><small>{user?.email}</small></span>
    </div><Tooltip title="Sair da conta" trigger={['hover', 'focus']}><button type="button" className="sidebar-logout-action" disabled={busy} onClick={() => void leave()} aria-label="Sair da conta"><LogOut size={14} strokeWidth={1.6} /></button></Tooltip>
  </div></div></footer>;
};
