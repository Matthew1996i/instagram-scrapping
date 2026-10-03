'use client';

import { useEffect, useState } from 'react';
import type { StoredPost } from '@/services/profiles/profiles.types';
import { PostViewer } from './post-viewer';

export function PostModal({ shortcode, avatarUrl, onClose }: { shortcode: string; avatarUrl?: string | null;
  onClose: () => void }) {
  const [post, setPost] = useState<StoredPost | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const keydown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', keydown);
    fetch(`/api/posts/${encodeURIComponent(shortcode)}`, { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error('unavailable'); return response.json() as Promise<StoredPost>; })
      .then(setPost).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => { controller.abort(); document.removeEventListener('keydown', keydown); document.body.style.overflow = originalOverflow; };
  }, [shortcode, onClose]);
  return <div className="postModal" role="dialog" aria-modal="true" aria-label="Publicação">
    <button type="button" className="postModalShade" onClick={onClose} aria-label="Fechar publicação" />
    <button type="button" className="postModalClose" onClick={onClose} aria-label="Fechar">×</button>
    {post ? <PostViewer post={post} avatarUrl={avatarUrl} /> : <div className="postModalLoading">{error ? 'Publicação indisponível no momento.' : 'Carregando publicação…'}</div>}
  </div>;
}
