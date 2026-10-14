'use client';
import { useOperationError } from '@/components/layout/use-operation-error';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { StoredPost } from '@/services/profiles/profiles.types';
import { PostViewer } from './post-viewer';
import { readPost } from '@/services/profiles/profiles.actions';

export function PostModal({ shortcode, avatarUrl, onClose }: { shortcode: string; avatarUrl?: string | null;
  onClose: () => void }) {
  const [post, setPost] = useState<StoredPost | null>(null);
  const [error, setError] = useState(false);
  useOperationError(error, 'Não foi possível carregar a publicação.');
  useEffect(() => {
    let disposed = false;
    let refreshing = false;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const keydown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', keydown);
    const refresh = async () => {
      if (refreshing || disposed) return;
      refreshing = true;
      try { const value = await readPost(shortcode); if (!disposed) { setPost(value); setError(false); } }
      catch { if (!disposed) setError(true); }
      finally { refreshing = false; }
    };
    void refresh();
    return () => { disposed = true; document.removeEventListener('keydown', keydown); document.body.style.overflow = originalOverflow; };
  }, [shortcode, onClose]);
  return <div className="postModal" role="dialog" aria-modal="true" aria-label="Publicação">
    <button type="button" className="postModalShade" onClick={onClose} aria-label="Fechar publicação" />
    <button type="button" className="postModalClose" onClick={onClose} aria-label="Fechar"><X size={18} strokeWidth={1.7} /></button>
    {post ? <PostViewer post={post} avatarUrl={avatarUrl} /> : <div className="postModalLoading">{error ? 'Publicação indisponível no momento.' : 'Carregando publicação…'}</div>}
  </div>;
}
