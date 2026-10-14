import Link from 'next/link';
import { PostImage } from './post-image';
import type { MouseEvent } from 'react';
import type { Post } from '@/services/profiles/profiles.types';
import { number } from '@/shared/format';
import { CommentIcon, HeartIcon, PlayIcon, ReelIcon, RepostIcon, ShareIcon } from './post-icons';
import { DeletedMarker } from './deleted-marker';

export const PostCard = ({ post, profile, onOpen }: { post: Post; profile: string; onOpen: (shortcode: string) => void }) => {
  const media = post.media;
  const metrics = media?.metrics ?? post.preview?.metrics;
  const caption = media?.caption?.trim() || post.preview?.caption?.trim() || '';
  const title = media?.title && media.title !== 'Instagram' ? media.title : caption || 'Publicação';
  const titleCharacters = Array.from(title);
  const href = `/posts/${post.shortcode}?profile=${encodeURIComponent(profile)}`;
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); onOpen(post.shortcode);
  };
  return <article className="postTile">
    <Link href={href} onClick={open} className="tileMain" aria-label={`Abrir ${post.type === 'reel' ? 'reel' : 'post'}: ${titleCharacters.slice(0, 100).join('')}`}>
      <PostImage shortcode={post.shortcode} src={media?.imageUrl || post.preview?.imageUrl || ''} alt={titleCharacters.slice(0, 120).join('')} loading="lazy" />
      {post.type === 'reel' && <span className="tileType"><ReelIcon /></span>}
    </Link>
    <div className="tileInfo"><Link href={href} onClick={open} className="tileCaption">{title}</Link>
      {post.collectionComplete === false && <small className="postCollectionStatus">Coletando comentários…</small>}
      <div className="tileStats">
        {post.isDeleted && <DeletedMarker deletedAt={post.deletedAt} />}
        {metrics?.likeCount != null && <span title="Curtidas"><HeartIcon />{number(metrics.likeCount)}</span>}
        <Link href={`${href}#comentarios`} onClick={open} title="Ver comentários"><CommentIcon />{number(post.collectedCommentCount ?? 0)}</Link>
        {metrics?.shareCount != null && <span title="Compartilhamentos"><ShareIcon />{number(metrics.shareCount)}</span>}
        <span title={metrics?.repostCount == null ? 'Reposts não informados pelo Instagram' : 'Reposts'}>
          <RepostIcon />{number(metrics?.repostCount)}</span>
        {(metrics?.viewCount ?? metrics?.playCount) != null && <span title="Visualizações"><PlayIcon />{number(metrics?.viewCount ?? metrics?.playCount)}</span>}
      </div>
    </div>
  </article>;
};
