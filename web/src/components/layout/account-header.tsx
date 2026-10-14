'use client';
import { useState } from 'react';
import { App, Avatar, Drawer, Dropdown } from 'antd';
import { LogOut, UserRound } from 'lucide-react';
import { useWorkspace } from './workspace-provider';
import { logout } from '@/services/auth/auth.actions';
export const AccountHeader = () => {
  const { context } = useWorkspace(), { message } = App.useApp();
  const [opened, setOpened] = useState(false), [busy, setBusy] = useState(false);
  const user = context?.user;
  const leave = async () => {
    setBusy(true);
    try { await logout(); }
    catch (error) { if (error instanceof Error && error.message.includes('NEXT_REDIRECT')) throw error; message.error('Não foi possível sair da conta.'); }
    finally { setBusy(false); }
  };
  const initials = user?.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return <><Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [
    { key: 'identity', disabled: true, label: <div><strong>{user?.name}</strong><div>{user?.email}</div></div> },
    { type: 'divider' }, { key: 'profile', icon: <UserRound size={14} />, label: 'Meu perfil', onClick: () => setOpened(true) },
    { key: 'logout', icon: <LogOut size={14} />, label: 'Sair da conta', disabled: busy, onClick: () => void leave() },
  ] }}><button className="header-account-trigger" aria-label="Menu da minha conta"><span className="header-account-copy"><strong>{user?.name || 'Minha conta'}</strong><small>Ver perfil</small></span><Avatar size={30} src={user?.avatarUrl}>{initials}</Avatar></button></Dropdown>
    <Drawer title="Meu perfil" open={opened} onClose={() => setOpened(false)} width={360}><dl className="account-details"><dt>Nome</dt><dd>{user?.name}</dd><dt>E-mail</dt><dd>{user?.email}</dd><dt>Workspace atual</dt><dd>{context?.workspace.name}</dd></dl></Drawer></>;
};
