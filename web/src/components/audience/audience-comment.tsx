import { ExternalLink } from 'lucide-react';
import type { CellComments } from '@/services/profiles/profiles.types';
import { date } from '@/shared/format';
export function AudienceComment({ comment, children }: { comment: CellComments['items'][number]; children?: React.ReactNode }) {
  return <article className="word-comment"><header><span className="word-comment-avatar" aria-hidden="true">{comment.username.slice(0, 1).toUpperCase()}</span>
    <div><strong>{comment.username ? `@${comment.username}` : 'Não informado'}</strong><time>{date(comment.createdAt)}</time></div>
    {comment.shortcode && <a href={`https://www.instagram.com/p/${encodeURIComponent(comment.shortcode)}/`} target="_blank" rel="noopener noreferrer" aria-label={`Ver publicação do comentário de @${comment.username}`} title="Abrir publicação no Instagram"><ExternalLink size={15}/></a>}</header>
    <p>{comment.text || 'Comentário sem texto'}</p>{children}
  </article>;
}
