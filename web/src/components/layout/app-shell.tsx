'use client';

import { useEffect, useRef, useState } from 'react';
import { useWorkspace } from './workspace-provider';
import { canManage, canConfigure } from '@/services/workspaces/workspaces.types';
import { BrandWordmark } from '@/components/brand/brand-wordmark';
import { brand } from '@/core/brand';
import { AccountFooter } from './account-footer';
import { PageHeaderFiltersProvider, PageHeaderFiltersSlot } from './page-header-filters';
import './page-header-filters.css';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, UsersRound, ChartNoAxesCombined, ChevronLeft, ShieldCheck, UserPlus } from 'lucide-react';

export const AppShell = ({ children, heading }: { children: React.ReactNode; heading?: React.ReactNode }) => {
  const pathname = usePathname();
  const { context } = useWorkspace();
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { const saved = localStorage.getItem('radar-sidebar-collapsed'); setCollapsed(saved === null ? window.innerWidth < 900 : saved === 'true'); }, []);
  const [hoverExpanded, setHoverExpanded] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(hoverTimer.current), []);
  const hover = (inside: boolean) => {
    clearTimeout(hoverTimer.current);
    if (collapsed) hoverTimer.current = setTimeout(() => setHoverExpanded(inside), inside ? 350 : 200);
  }
  const toggleSidebar = () => { clearTimeout(hoverTimer.current); setHoverExpanded(false); setCollapsed(value => { localStorage.setItem('radar-sidebar-collapsed', String(!value)); return !value; }); }
  return <PageHeaderFiltersProvider><div data-sidebar-pinned={!collapsed} className={`app-shell${collapsed && !hoverExpanded ? ' sidebar-collapsed' : ''}`}>
    <aside onPointerEnter={event => { if (event.pointerType === 'mouse') hover(true); }} onPointerLeave={() => hover(false)} className="app-navigation" aria-label="Navegação principal">
      <div className="sidebar-header"><Link href="/" className="sidebar-brand" aria-label={`${brand.name}: Seus perfis`} title={brand.name}><BrandWordmark compact /></Link>
        <button className="sidebar-toggle" type="button" onClick={toggleSidebar} aria-label={hoverExpanded ? 'Fixar lateral aberta' : collapsed ? 'Expandir lateral' : 'Recolher lateral'} aria-expanded={!collapsed || hoverExpanded}><ChevronLeft size={14} className="sidebar-toggle-arrow" /></button></div>
      <nav>
        <section className="sidebar-category" aria-label="Monitoramento">
          <div className="sidebar-section-label">Monitoramento</div>
          <Link href="/" className={`home-navigation${pathname === '/' ? ' active' : ''}`} aria-current={pathname === '/' ? 'page' : undefined} title="Seus perfis"><UsersRound size={16} strokeWidth={1.7} /><span>Seus perfis</span></Link>
          <Link href="/brand" className={`home-navigation${pathname === '/brand' ? ' active' : ''}`} aria-current={pathname === '/brand' ? 'page' : undefined} title="Minha marca"><ChartNoAxesCombined size={16} strokeWidth={1.7} /><span>Minha marca</span></Link>
        </section>
        {canManage(context?.workspace) && <section className="sidebar-category" aria-label="Administração">
          <div className="sidebar-section-label">Administração</div>
          {([
            ['/settings/groups', 'Grupos', UsersRound], ['/settings/access-profiles', 'Perfis de acesso', ShieldCheck], ['/settings/users', 'Usuários e convites', UserPlus],
          ] as const).filter(([href]) => canConfigure(context?.workspace, 'read', href.endsWith('/groups') ? 'groups' : href.endsWith('/users') ? 'users' : 'access-profiles')).map(([href, label, Icon]) => <Link key={href} href={href} className={`home-navigation${pathname === href ? ' active' : ''}`} aria-current={pathname === href ? 'page' : undefined} title={label}><Icon size={16} strokeWidth={1.7} /><span>{label}</span></Link>)}
        </section>}
      </nav>
      <AccountFooter />
    </aside>
    <div className="app-stage">
      {heading && <header className="topbar"><div className="topbar-content"><div className="topbar-identity">{pathname.startsWith('/profiles/') && <Link href="/" className="header-back" aria-label="Voltar para Seus perfis" title="Voltar para Seus perfis"><ArrowLeft size={18} strokeWidth={1.7} /></Link>}{heading}</div><PageHeaderFiltersSlot /></div></header>}
      <main id="main-content">{children}</main>
    </div>
  </div></PageHeaderFiltersProvider>;
}
