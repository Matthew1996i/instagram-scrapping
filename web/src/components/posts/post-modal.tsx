'use client';
import { useOperationError } from '@/components/layout/use-operation-error';

import { useEffect } from 'react';
import { useAppQuery } from '@/core/query/use-app-query';
import { X } from 'lucide-react';
import { PostViewer } from './post-viewer';
import { readPost } from '@/services/profiles/profiles.actions';

export function PostModal({ shortcode, avatarUrl, onClose }: { shortcode: string; avatarUrl?: string | null;
  onClose: () => void }) {
  const query = useAppQuery('posts', ['detail', shortcode], () => readPost(shortcode));
  const post = query.data, error = query.isError;
  useOperationError(query.error?.message, 'Não foi possível carregar a publicação.');
  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const keydown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', keydown);
    return () => { document.removeEventListener('keydown', keydown); document.body.style.overflow = originalOverflow; };
  }, [shortcode, onClose]);
  return <div className="postModal" role="dialog" aria-modal="true" aria-label="Publicação">
    <button type="button" className="postModalShade" onClick={onClose} aria-label="Fechar publicação" />
    <button type="button" className="postModalClose" onClick={onClose} aria-label="Fechar"><X size={18} strokeWidth={1.7} /></button>
    {post ? <PostViewer post={post} avatarUrl={avatarUrl} /> : <div className="postModalLoading">{error ? 'Publicação indisponível no momento.' : 'Carregando publicação…'}</div>}
  </div>;
}
