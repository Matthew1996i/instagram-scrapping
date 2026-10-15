import Link from 'next/link';
import { BrandWordmark } from '@/components/brand/brand-wordmark';
import { brand } from '@/core/brand';
import './auth-story.css';

export const AuthStory = () => <section className="auth-story" aria-label={brand.name}>
  <picture>
    <source media="(max-width: 700px)" srcSet="/branding/auth-lynx-mobile.avif" type="image/avif" />
    <source media="(max-width: 700px)" srcSet="/branding/auth-lynx-mobile.webp" type="image/webp" />
    <source srcSet="/branding/auth-lynx.avif" type="image/avif" />
    <img className="auth-story-photo" src="/branding/auth-lynx.webp" width={1600} height={1143} alt="" fetchPriority="high" loading="eager" decoding="async" />
  </picture>
  <Link href="/login" className="auth-brand" aria-label={brand.name}><BrandWordmark /></Link>
  <div className="auth-story-content">
    <span className="eyebrow">UM OLHAR MAIS ATENTO. UMA MARCA MAIS FORTE.</span>
    <h2>Enxergue além<br />dos números.</h2>
    <p>Entenda cada movimento dos seus perfis.<br />Transforme percepção em direção.</p>
  </div>
  <div className="auth-story-footer"><span>Observe. Entenda. Evolua.</span><a href="https://unsplash.com/photos/_0QPhW86i5M" target="_blank" rel="noreferrer">Foto: Masood Aslami / Unsplash</a></div>
</section>;
