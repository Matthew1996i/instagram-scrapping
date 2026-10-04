import { AntdRegistry } from '@ant-design/nextjs-registry';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Refresh } from '@/components/refresh/refresh';
import { JevSettingsDrawer } from '@/components/settings/jev-settings-drawer';
import 'antd/dist/reset.css';
import './globals.css';
import { Geist } from "next/font/google";
import { cn } from "@/lib/utils";

const geist = Geist({subsets:['latin'],variable:'--font-sans'});

export const metadata: Metadata = { title: 'Métricas Instagram', description: 'Métricas de perfis Instagram' };

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR" className={cn("font-sans", geist.variable)}><body><AntdRegistry><Refresh /><header className="topbar"><Link href="/" className="brand">◉ Métricas <span>Instagram</span></Link><JevSettingsDrawer /></header><main>{children}</main></AntdRegistry></body></html>;
}
