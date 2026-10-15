'use client';
import { useState } from 'react';
import { App, Dropdown, Tooltip } from 'antd';
import { LogOut, UserRound } from 'lucide-react';
import { useWorkspace } from './workspace-provider';
import { logout } from '@/services/auth/auth.actions';
import { AccountProfileDrawer } from './account-profile-drawer';
import './account-header.css';
import { useSessionMutation } from '@/core/query/use-app-query';

export const AccountHeader = () => {
  const { context } = useWorkspace(), { message } = App.useApp();
  const [opened, setOpened] = useState(false), [menuOpen, setMenuOpen] = useState(false);
  const leaveMutation = useSessionMutation('auth', logout), busy = leaveMutation.isPending;
  const user = context?.user;
  const showProfile = () => { setMenuOpen(false); setOpened(true); };
  const leave = async () => {
    try { await leaveMutation.mutateAsync(); }
    catch (error) { if (error instanceof Error && error.message.includes('NEXT_REDIRECT')) throw error; message.error('Não foi possível sair da conta.'); }
  };
  const initials = user?.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return <><div className="header-account">
    <Dropdown trigger={['click']} open={menuOpen} onOpenChange={setMenuOpen} placement="bottomRight" classNames={{ root: 'header-account-menu' }} menu={{ items: [
      { key: 'profile', icon: <UserRound size={16} />, label: 'Meu perfil', onClick: showProfile },
      { type: 'divider' },
      { key: 'logout', icon: <LogOut size={16} />, label: busy ? 'Saindo…' : 'Sair da conta', danger: true, disabled: busy, onClick: () => void leave() },
    ] }}><Tooltip title="Menu da conta" open={menuOpen ? false : undefined}><button type="button" className="header-account-menu-trigger" aria-label="Menu da minha conta" aria-haspopup="menu" aria-expanded={menuOpen}>
      <span className="account-menu-avatar">{user?.avatarUrl ? <img src={user.avatarUrl} alt={user.name || 'Minha conta'} width={36} height={36} /> : initials}</span>
    </button></Tooltip></Dropdown>
  </div><AccountProfileDrawer open={opened} onClose={() => setOpened(false)} /></>;
};
