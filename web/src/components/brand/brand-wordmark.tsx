import localFont from 'next/font/local';
import Image from 'next/image';
import { brand } from '@/core/brand';
import './brand-wordmark.css';
const sora = localFont({ src: '../../app/fonts/sora-latin-600.woff2', weight: '600', display: 'swap' });
export const BrandWordmark = ({ compact = false }: { compact?: boolean }) => <span className={`${sora.className} brand-wordmark${compact ? ' brand-wordmark-compact' : ''}`}>
  <Image priority className="brand-wordmark-symbol" src="/branding/lince-symbol.png" width={36} height={36} sizes="36px" alt="" /><span className="brand-wordmark-label">{brand.name}</span>
</span>;
