'use client';
import { useEffect, useRef, useState } from 'react';
import { UserRound } from 'lucide-react';
import './profile-avatar.css';
export function ProfileAvatar({ src, name, className = '' }: { src?: string | null; name: string; className?: string }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => { if (image.current?.complete && image.current.naturalWidth > 0 && src) setLoadedSource(src); }, [src]);
  const [loadedSource, setLoadedSource] = useState<string | null>(null), [failedSource, setFailedSource] = useState<string | null>(null);
  useEffect(() => {
    if (!failedSource) return;
    const retry = setTimeout(() => setFailedSource(null), 5 * 60_000);
    return () => clearTimeout(retry);
  }, [failedSource]);
  const available = !!src && failedSource !== src, loaded = available && loadedSource === src;
  return <span className={`profileAvatar ${available && !loaded ? 'profileAvatar-loading' : ''} ${className}`} role="img" aria-label={`Foto de ${name}`} aria-busy={available && !loaded}>
    {!available && <UserRound aria-hidden="true" />}
    {available && <img ref={image} src={src!} alt="" loading="eager" decoding="async" style={{ opacity: loaded ? 1 : 0 }}
      onLoad={() => setLoadedSource(src!)} onError={() => setFailedSource(src!)} />}
  </span>;
}
