'use client';

import { useEffect, useState } from 'react';
import { Tooltip } from 'antd';
import { useWorkspace } from './workspace-provider';
import { canManage, canConfigure, canViewBrand } from '@/services/workspaces/workspaces.types';
import { BrandWordmark } from '@/components/brand/brand-wordmark';
import { brand } from '@/core/brand';
import { AccountFooter } from './account-footer';
import { AccountHeader } from './account-header';
import { PageHeaderFiltersProvider, PageHeaderFiltersSlot, PageHeaderHeadingSlot } from './page-header-filters';
import './page-header-filters.css';
import './app-chrome.css';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, UsersRound, ScanEye, ChevronLeft, ShieldCheck, UserPlus, Layers3 } from 'lucide-react';

export const AppShell = ({ children }: { children: React.ReactNode }) => {
  const pathname = usePathname();
  const { context } = useWorkspace();
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { const saved = localStorage.getItem('radar-sidebar-collapsed'); setCollapsed(saved === null ? window.innerWidth < 900 : saved === 'true'); }, []);
  const toggleSidebar = () => setCollapsed(value => { localStorage.setItem('radar-sidebar-collapsed', String(!value)); return !value; });
  return <PageHeaderFiltersProvider><div data-sidebar-pinned={!collapsed} className={`app-shell${collapsed ? ' sidebar-collapsed' : ''}`}>
    <aside className="app-navigation" aria-label="Navegação principal">
      <div className="sidebar-header"><Link href="/" className="sidebar-brand" aria-label={`${brand.name}: Seus perfis`} title={brand.name}><BrandWordmark compact /></Link>
        <button className="sidebar-toggle" type="button" onClick={toggleSidebar} aria-label={collapsed ? 'Expandir lateral' : 'Recolher lateral'} aria-expanded={!collapsed}><ChevronLeft size={14} className="sidebar-toggle-arrow" /></button></div>
      <nav>
        <section className="sidebar-category" aria-label="Monitoramento">
          <div className="sidebar-section-label">Monitoramento</div>
          <Tooltip title="Seus perfis" placement="right"><Link href="/" className={`home-navigation${pathname === '/' || pathname.startsWith('/connected-profiles/') ? ' active' : ''}`} aria-current={pathname === '/' || pathname.startsWith('/connected-profiles/') ? 'page' : undefined} aria-label="Seus perfis"><UsersRound size={16} strokeWidth={1.7} /><span>Seus perfis</span></Link></Tooltip>
          <Tooltip title="Monitoramento" placement="right"><Link href="/monitoring" className={`home-navigation${pathname === '/monitoring' || pathname.startsWith('/profiles/') ? ' active' : ''}`} aria-current={pathname === '/monitoring' || pathname.startsWith('/profiles/') ? 'page' : undefined} aria-label="Monitoramento"><ScanEye size={16} strokeWidth={1.7} /><span>Monitoramento</span></Link></Tooltip>
          {canViewBrand(context?.workspace) && <Tooltip title="Perfis de análise" placement="right"><Link href="/brand/configurations" className={`home-navigation${pathname.startsWith('/brand/configurations') ? ' active' : ''}`} aria-current={pathname.startsWith('/brand/configurations') ? 'page' : undefined} aria-label="Perfis de análise"><Layers3 size={16} strokeWidth={1.7} /><span>Perfis de análise</span></Link></Tooltip>}
        </section>
        {canManage(context?.workspace) && <section className="sidebar-category" aria-label="Administração">
          <div className="sidebar-section-label">Administração</div>
          {([
            ['/settings/users', 'Usuários', UserPlus], ['/settings/groups', 'Grupos', UsersRound], ['/settings/access-profiles', 'Permissões', ShieldCheck],
          ] as const).filter(([href]) => canConfigure(context?.workspace, 'read', href.endsWith('/groups') ? 'groups' : href.endsWith('/users') ? 'users' : 'access-profiles')).map(([href, label, Icon]) => <Tooltip key={href} title={label} placement="right"><Link href={href} className={`home-navigation${pathname === href ? ' active' : ''}`} aria-current={pathname === href ? 'page' : undefined} aria-label={label}><Icon size={16} strokeWidth={1.7} /><span>{label}</span></Link></Tooltip>)}
        </section>}
      </nav>
      <AccountFooter />
    </aside>
    <div className="app-stage">
      {<header className="topbar"><div className="topbar-content"><div className="topbar-identity">{(pathname.startsWith('/profiles/') || pathname.startsWith('/connected-profiles/')) && <Link href={pathname.startsWith('/profiles/') ? '/monitoring' : '/'} className="header-back" aria-label={pathname.startsWith('/profiles/') ? 'Voltar para Monitoramento' : 'Voltar para Seus perfis'} title={pathname.startsWith('/profiles/') ? 'Voltar para Monitoramento' : 'Voltar para Seus perfis'}><ArrowLeft size={18} strokeWidth={1.7} /></Link>}<PageHeaderHeadingSlot /></div><PageHeaderFiltersSlot /><AccountHeader /></div></header>}
      <main id="main-content">{children}</main>
    </div>
  </div></PageHeaderFiltersProvider>;
}
