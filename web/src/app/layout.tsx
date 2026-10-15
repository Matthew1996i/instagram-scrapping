import { AntdRegistry } from '@ant-design/nextjs-registry';
import type { Metadata } from 'next';
import { brand } from '@/core/brand';
import 'antd/dist/reset.css';
import './globals.css';
import '@/components/layout/sidebar.css';
import '@/components/layout/sidebar-theme.css';
import '@/components/layout/field-focus.css';
import '@/components/layout/scrollbar.css';
import localFont from 'next/font/local';
import { cn } from "@/lib/utils";
import { authContext, workspaceRequest } from '@/services/workspaces/workspaces.service';
import { WorkspaceProvider } from '@/components/layout/workspace-provider';
import { UiProvider } from '@/components/layout/ui-provider';
import { QueryProvider } from '@/core/query/query-provider';
import { serverQuery } from '@/core/query/server-query';

const geist = localFont({ src: './fonts/geist-latin.woff2', weight: '100 900', display: 'swap', variable: '--font-sans' });

export const metadata: Metadata = {
  title: { default: brand.name, template: `%s | ${brand.name}` },
  description: brand.description,
  icons: { icon: { url: '/branding/lince-favicon.png', type: 'image/png', sizes: '64x64' } },
};

export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  const context = await serverQuery('account', ['context'], async () => await authContext() ?? null) ?? undefined;
  const workspaces = context ? await serverQuery('workspaces', ['selector'], async () => (await workspaceRequest<{ workspaces: { _id: string; name: string }[] }>('/workspaces')).workspaces) : [];
  const scope = `${context?.user.id || 'guest'}:${context?.workspace.id || 'none'}:${JSON.stringify(context?.workspace.grants || [])}`;
  return <html lang="pt-BR" className={cn("font-sans", geist.variable)}><body><a className="skip-link" href="#main-content">Ir para o conteúdo</a><AntdRegistry><UiProvider><QueryProvider key={scope} scope={scope}><WorkspaceProvider key={scope} context={context} workspaces={workspaces}>{children}</WorkspaceProvider></QueryProvider></UiProvider></AntdRegistry></body></html>;
}
