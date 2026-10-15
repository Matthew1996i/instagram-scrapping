'use client';
import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { apiAssetUrl, imageUrl } from '@/shared/image-url';

export function PostImage({ src, alt, loading, shortcode, position = 0, width = 640 }: { src?: string | null; alt: string; loading?: 'lazy' | 'eager'; shortcode?: string; position?: number; width?: 64 | 96 | 160 | 320 | 640 | 1080 }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  useEffect(() => {
    if (!failedSource) return;
    const retry = setTimeout(() => setFailedSource(null), 30000);
    return () => clearTimeout(retry);
  }, [failedSource]);
  return src && failedSource !== src
    ? <img src={shortcode ? apiAssetUrl(`/images?post=${encodeURIComponent(shortcode)}&position=${position}&width=${width}`) : imageUrl(src, width)} alt={alt} loading={loading} decoding="async" onError={() => setFailedSource(src)} />
    : <span className="postImageUnavailable" role="img" aria-label="Imagem indisponível"><ImageOff aria-hidden="true" size={28} strokeWidth={1.25} /></span>;
}
