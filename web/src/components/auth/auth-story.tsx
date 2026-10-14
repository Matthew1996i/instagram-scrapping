import Image from 'next/image';
import Link from 'next/link';
import { BrandWordmark } from '@/components/brand/brand-wordmark';
import { brand } from '@/core/brand';
import './auth-story.css';

export const AuthStory = () => <section className="auth-story" aria-label={brand.name}>
  <Image className="auth-story-photo" src="/branding/auth-lynx.webp" alt="" fill priority sizes="(max-width: 700px) 100vw, 52vw" />
  <Link href="/login" className="auth-brand" aria-label={brand.name}><BrandWordmark /></Link>
  <div className="auth-story-content">
    <span className="eyebrow">UM OLHAR MAIS ATENTO. UMA MARCA MAIS FORTE.</span>
    <h2>Enxergue além<br />dos números.</h2>
    <p>Entenda cada movimento dos seus perfis.<br />Transforme percepção em direção.</p>
  </div>
  <div className="auth-story-footer"><span>Observe. Entenda. Evolua.</span><a href="https://unsplash.com/photos/_0QPhW86i5M" target="_blank" rel="noreferrer">Foto: Masood Aslami / Unsplash</a></div>
</section>;
