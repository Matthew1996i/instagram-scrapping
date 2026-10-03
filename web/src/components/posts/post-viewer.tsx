'use client';

import { useState } from 'react';
import { VideoPlayer } from './video-player';
import type { StoredPost } from '@/services/profiles/profiles.types';
import { date, number } from '@/shared/format';
import { DeletedMarker } from './deleted-marker';

export const PostViewer = ({ post, avatarUrl }: { post: StoredPost; avatarUrl?: string | null }) => {
  const owner = post.author?.username || 'Instagram';
  const media = post.media;
  const metrics = media?.metrics ?? post.preview?.metrics;
  const [selected, setSelected] = useState(0);
  const assets = post.assets?.length ? [...post.assets].sort((a, b) => a.position - b.position)
    : [{ position: 0, type: post.videoUrl ? 'video' as const : 'image' as const,
      imageUrl: media?.imageUrl || post.preview?.imageUrl || null, videoUrl: post.videoUrl ?? null }];
  const asset = assets[Math.min(selected, assets.length - 1)];
  return <article className="postViewer">
    <div className="postViewerMedia">{asset.videoUrl ? <VideoPlayer key={selected} src={asset.videoUrl} poster={asset.imageUrl} externalUrl={post.url} />
      : asset.imageUrl ? <img src={asset.imageUrl} alt={asset.accessibilityCaption || media?.caption?.slice(0, 120) || `Publicação de ${owner}`} />
        : <span>Mídia indisponível</span>}
      {assets.length > 1 && <><button type="button" className="carouselPrevious" aria-label="Imagem anterior"
        disabled={selected === 0} onClick={() => setSelected(index => index - 1)}>‹</button>
      <button type="button" className="carouselNext" aria-label="Próxima imagem"
        disabled={selected === assets.length - 1} onClick={() => setSelected(index => index + 1)}>›</button>
      <div className="carouselDots" aria-label={`Imagem ${selected + 1} de ${assets.length}`}>{assets.map((item, index) =>
        <button type="button" key={`${item.position}-${index}`} aria-label={`Mostrar imagem ${index + 1}`}
          aria-current={index === selected ? 'true' : undefined} onClick={() => setSelected(index)} />)}</div></>}</div>
    <div className="postViewerPanel"><header className="postViewerHeader"><div className="postViewerAvatar">@{(avatarUrl || post.author?.profile_picture_url) &&
      <img src={avatarUrl || post.author?.profile_picture_url || ''} alt="" onError={event => { event.currentTarget.style.display = 'none'; }} />}</div>
      <div><strong>{owner}</strong>{post.author?.is_verified && <span className="verified" title="Conta verificada">✓</span>}<small>{post.author?.full_name || (post.type === 'reel' ? 'Reel' : 'Publicação')}</small>{post.isDeleted && <DeletedMarker deletedAt={post.deletedAt} />}</div>
      <a href={post.url} target="_blank" rel="noreferrer" title="Abrir no Instagram" className="postExternal">⋯</a></header>
      <div className="postViewerScroll" id="comentarios"><div className="postViewerCaption"><strong>{owner}</strong><p>{media?.caption || post.preview?.caption || 'Legenda não disponível'}</p><small>{date(media?.publishedAt || post.preview?.publishedAt)}</small></div>
        <div className="postViewerComments">{post.comments?.map(comment => <div key={comment.id} className={`postViewerComment${comment.parent_id ? ' postViewerReply' : ''}`}><div className="commentAvatar">@{comment.author?.profile_picture_url && <img src={comment.author.profile_picture_url} alt="" onError={event => { event.currentTarget.style.display = 'none'; }} />}</div><div><strong>{comment.username}</strong> <span>{comment.text}</span><small>{date(comment.created_at)} {comment.is_deleted && <DeletedMarker deletedAt={comment.deleted_at} />}</small></div></div>)}
          {!post.comments?.length && <p className="empty">Nenhum comentário disponível.</p>}</div></div>
      <footer className="postViewerFooter"><div className="postViewerFigures"><span><strong>{number(metrics?.likeCount)}</strong> curtidas</span>{!!post.comments?.length && <span><strong>{number(post.comments.length)}</strong> {post.comments.length === 1 ? 'comentário' : 'comentários'}</span>}{metrics?.shareCount != null && <span><strong>{number(metrics.shareCount)}</strong> compartilhamentos</span>}<span><strong>{number(metrics?.repostCount)}</strong> reposts</span>{(metrics?.viewCount ?? metrics?.playCount) != null && <span><strong>{number(metrics?.viewCount ?? metrics?.playCount)}</strong> visualizações</span>}</div>
        <small>Publicado em {date(media?.publishedAt || post.preview?.publishedAt)}</small></footer></div>
  </article>;
};
