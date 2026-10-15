'use client';
import { useEffect, useState } from 'react';


export function ProfileAvatar({ src, name, className = '' }: {
  src?: string | null; name: string; className?: string;
}) {
  const [loadedSource, setLoadedSource] = useState<string | null>(null);
  const [failedSource, setFailedSource] = useState<string | null>(null);
  useEffect(() => {
    if (!failedSource) return;
    const retry = setTimeout(() => setFailedSource(null), 5 * 60_000);
    return () => clearTimeout(retry);
  }, [failedSource]);
  const available = src && failedSource !== src;
  return <span className={`profileAvatar ${className}`} role="img" aria-label={`Foto de ${name}`}>
    <span className="profileAvatar-initials" aria-hidden="true">{name.replace(/^@/, '').split(/[._\s]+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span>
    {available && <img src={src} alt="" loading="lazy" decoding="async" style={{ opacity: loadedSource === src ? 1 : 0 }} onLoad={() => setLoadedSource(src)} onError={() => setFailedSource(src)} />}
  </span>;
}
