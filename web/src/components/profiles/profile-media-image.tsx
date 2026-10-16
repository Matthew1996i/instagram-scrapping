'use client';
import { useState } from 'react';
import { Image } from 'antd';
import { ImageOff } from 'lucide-react';
import './profile-media-image.css';
export function ProfileMediaImage({ src, alt, size = 44 }: { src: string; alt: string; size?: number }) {
  const [loaded, setLoaded] = useState<string | null>(null), [failed, setFailed] = useState<string | null>(null);
  const ready = loaded === src;
  return <span className={`profile-media-image ${!ready && failed !== src ? 'profile-media-image-loading' : ''}`} style={{ width: size, height: size }}>
    {failed === src ? <span className="profile-media-image-fallback" role="img" aria-label={`${alt} indisponível`}><ImageOff size={16} aria-hidden="true" /></span> :
      <Image src={src} alt={alt} width={size} height={size} style={{ objectFit: 'cover', opacity: ready ? 1 : 0, visibility: ready ? 'visible' : 'hidden' }}
        onLoad={() => setLoaded(src)} onError={() => setFailed(src)} />}
  </span>;
}
